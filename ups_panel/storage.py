"""Bounded SQLite aggregates: 10 seconds/7 days, 60 seconds/90 days, UTC days/365 days."""
import copy
import hashlib
import json
import math
from collections import OrderedDict
from contextlib import contextmanager, nullcontext
from datetime import datetime
from functools import wraps
from itertools import groupby
from pathlib import Path
import sqlite3
from threading import Lock, RLock
import time

from .power import finite_number
from .battery_sessions import BatterySessions
from .battery_capacity import BatteryCapacity
from .energy_usage import EnergyUsage, TZ
from . import usage_analysis, timeline

METRICS = ('battery_energy_estimate_w', 'ac_input_estimate_w', 'battery_charge_current_candidate_a', 'battery_discharge_current_candidate_a', 'battery_charge_power_candidate_w', 'battery_discharge_power_candidate_w', 'soc', 'power_w', 'dc_power_estimate_w', 'input_voltage', 'output_voltage', 'adapter_input_voltage_v', 'ups_output_voltage_v', 'current', 'battery_voltage', 'cell_delta_mv')
CONTEXT_FIELDS = ('calibration_profile', 'calibration_revision', 'calibration_coefficients', 'ac_estimate_model', 'battery_estimate_basis',
                  'ac_estimate_quality', 'battery_estimate_quality', 'formula_version', 'decoder_version',
                  'calibration_schema', 'ac_voltage_nominal_v')
MAX_PENDING_BUCKETS = 4096
# Mixed modes and calibration changes can more than double the ~1,200
# time windows. Keep room for a complete long scan to avoid cyclic eviction.
MAX_HISTORY_GROUPS = 4096
DAY = 86400


def synchronized(method):
    @wraps(method)
    def wrapped(self, *args, **kwargs):
        with self._lock:
            return method(self, *args, **kwargs)
    return wrapped


def sample_context(sample):
    return {key: sample[key] for key in CONTEXT_FIELDS if sample.get(key) is not None}


def metrics(sample):
    result = {k: sample.get(k) for k in METRICS}
    # Freeze legacy history; do not combine different power formulas.
    if sample.get('formula_version', 1) >= 2:
        result.pop('power_w', None)
    if sample.get('decoder_version', 1) >= 3:
        result.pop('input_voltage', None)
        result.pop('output_voltage', None)
    result.update({f'cell_{i + 1}': v for i, v in enumerate(sample.get('cells', []))})
    return {k: v for k, v in result.items() if finite_number(v)}


def combine(old, new):
    result = dict(old)
    for key, value in new.items():
        if key in result:
            a = result[key]
            result[key] = [a[0] + value[0], a[1] + value[1], min(a[2], value[2]), max(a[3], value[3])]
        else:
            result[key] = value
    return result


def _history_metrics(payloads, cache):
    """Reduce in source order. Only the ordered metric JSON affects these three maps."""
    digest = None
    if cache is not None:
        # A raw NUL is invalid in JSON, so record boundaries are unambiguous.
        if any('\0' in value for value in payloads):
            raise ValueError('Invalid metric JSON')
        digest = hashlib.sha256('\0'.join(payloads).encode()).digest()
        if digest in cache:
            cache.move_to_end(digest)
            return tuple(part.copy() for part in cache[digest])

    totals = {}
    for payload in payloads:
        for name, value in json.loads(payload).items():
            current = totals.get(name)
            if current is None:
                totals[name] = value
            else:
                current[0] += value[0]
                current[1] += value[1]
                if value[2] < current[2]:
                    current[2] = value[2]
                if value[3] > current[3]:
                    current[3] = value[3]
    result = ({k: v[2] for k, v in totals.items()},
              {k: v[3] for k, v in totals.items()},
              {k: round(v[0] / v[1], 4) for k, v in totals.items()})
    if cache is not None:
        # Bound retained output even when many contexts split a time bucket.
        if len(cache) >= MAX_HISTORY_GROUPS:
            cache.popitem(last=False)
        cache[digest] = tuple(part.copy() for part in result)
    return result


class Store:
    def __init__(self, path):
        self._lock = RLock()
        # Independent of the ingestion lock. Only long minute queries queue here.
        self._history_lock = Lock()
        self._history_cache = OrderedDict()
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as db:
            db.executescript('''
                PRAGMA journal_mode=WAL;
                CREATE TABLE IF NOT EXISTS events (
                  id INTEGER PRIMARY KEY, timestamp REAL, kind TEXT, detail TEXT);
                CREATE INDEX IF NOT EXISTS events_time ON events(timestamp);
                CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
            ''')
            self._migrate(db)
            self.battery_sessions = BatterySessions(db)
            self.battery_capacity = BatteryCapacity(db)
            self.energy_usage = EnergyUsage(db)
            usage_analysis.initialize(db)
            timeline.initialize(db)
            self.timeline_identities = dict(db.execute(
                "SELECT substr(key, 10), value FROM meta WHERE key IN ('timeline_calibration','timeline_nut')"))
        self.pending = {}
        self.dropped_buckets = 0
        self.last_ts = float(self.get_meta('last_ts') or 0)
        self.last_state = self.get_meta('state')
        self.last_flush = time.monotonic()
        self.last_prune = 0

    @contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=3)
        try:
            with db:
                yield db
        finally:
            db.close()

    def _migrate(self, db):
        db.execute('BEGIN IMMEDIATE')
        version = db.execute('PRAGMA user_version').fetchone()[0]
        if version > 2:
            raise ValueError('History database was created by a newer version')
        columns = {row[1] for row in db.execute('PRAGMA table_info(samples)')}
        if columns and 'context' not in columns:
            db.execute('ALTER TABLE samples RENAME TO samples_v1')
        db.execute('''CREATE TABLE IF NOT EXISTS samples (
            resolution INTEGER, bucket INTEGER, first REAL, last REAL, count INTEGER,
            mode TEXT, metrics TEXT, context TEXT NOT NULL,
            PRIMARY KEY(resolution,bucket,mode,context))''')
        if columns and 'context' not in columns:
            # Previous releases did not persist model provenance. Keep those rows
            # separate and explicitly unidentified instead of inventing metadata.
            db.execute('''INSERT INTO samples SELECT resolution,bucket,first,last,count,
                mode,metrics,'{"provenance":"legacy_unrecorded"}' FROM samples_v1''')
            db.execute('DROP TABLE samples_v1')
        # Keep schema version 2 readable by previous releases. They leave daily
        # rows and this checkpoint untouched, so a later upgrade can catch up.
        db.execute('''CREATE TABLE IF NOT EXISTS daily_rollup_checkpoint (
            bucket INTEGER, first REAL, last REAL, count INTEGER,
            mode TEXT, metrics TEXT, context TEXT NOT NULL,
            PRIMARY KEY(bucket,mode,context))''')
        self._rollup_daily(db)
        db.execute('PRAGMA user_version=2')

    @staticmethod
    def _rollup_daily(db):
        """Add only new minute contributions, in the same transaction as their source rows.

        The last processed minute can be appended to by this or an older release.
        Its checkpoint supplies the previous sum/count so those contributions are
        not counted twice. Reusing the full minute's min/max is safe: extrema are
        idempotent and the earlier observations already belong to the same day.
        """
        row = db.execute('SELECT value FROM meta WHERE key=?', ('daily_rollup_cursor',)).fetchone()
        cursor = float(row[0]) if row else None
        cursor_bucket = int(cursor // 60 * 60) if cursor is not None else None
        if cursor is None:
            rows = db.execute('''SELECT bucket,first,last,count,mode,metrics,context
                                 FROM samples WHERE resolution=60 ORDER BY bucket,first''')
        else:
            rows = db.execute('''SELECT bucket,first,last,count,mode,metrics,context
                                 FROM samples WHERE resolution=60 AND bucket>=? AND last>?
                                 ORDER BY bucket,first''', (cursor_bucket, cursor))
        checkpoint = {(bucket, mode, context): (count, json.loads(values))
                      for bucket, count, mode, values, context in db.execute(
                          'SELECT bucket,count,mode,metrics,context FROM daily_rollup_checkpoint')}
        additions = {}
        latest = None
        for bucket, first, last, count, mode, encoded, context in rows:
            latest = last if latest is None else max(latest, last)
            values = json.loads(encoded)
            previous = checkpoint.get((bucket, mode, context)) if bucket == cursor_bucket else None
            if previous:
                previous_count, previous_values = previous
                count -= previous_count
                if count < 0:
                    raise ValueError('Minute history no longer matches its daily checkpoint')
                delta = {}
                for key, value in values.items():
                    before = previous_values.get(key, [0, 0, value[2], value[3]])
                    metric_count = value[1] - before[1]
                    if metric_count < 0:
                        raise ValueError('Minute metric no longer matches its daily checkpoint')
                    if metric_count:
                        delta[key] = [value[0] - before[0], metric_count, value[2], value[3]]
                values = delta
            if count == 0:
                continue
            key = (int(bucket // DAY * DAY), mode, context)
            item = additions.setdefault(key, {'first': first, 'last': last, 'count': 0, 'metrics': {}})
            item['first'] = min(item['first'], first)
            item['last'] = max(item['last'], last)
            item['count'] += count
            item['metrics'] = combine(item['metrics'], values)
        if latest is None:
            return
        for (bucket, mode, context), entry in additions.items():
            previous = db.execute('''SELECT first,last,count,metrics FROM samples
                                     WHERE resolution=? AND bucket=? AND mode=? AND context=?''',
                                  (DAY, bucket, mode, context)).fetchone()
            values = combine(json.loads(previous[3]), entry['metrics']) if previous else entry['metrics']
            db.execute('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?,?)',
                       (DAY, bucket, min(previous[0], entry['first']) if previous else entry['first'],
                        max(previous[1], entry['last']) if previous else entry['last'],
                        (previous[2] if previous else 0) + entry['count'], mode, json.dumps(values), context))
        # The source rows and cursor/checkpoint commit together, including during
        # upgrade. A restart cannot observe a cursor ahead of its daily totals.
        last_bucket = int(latest // 60 * 60)
        db.execute('DELETE FROM daily_rollup_checkpoint')
        db.execute('''INSERT INTO daily_rollup_checkpoint
                      SELECT bucket,first,last,count,mode,metrics,context
                      FROM samples WHERE resolution=60 AND bucket=?''', (last_bucket,))
        db.execute('INSERT OR REPLACE INTO meta VALUES(?,?)', ('daily_rollup_cursor', str(latest)))

    def get_meta(self, key):
        with self.connect() as db:
            row = db.execute('SELECT value FROM meta WHERE key=?', (key,)).fetchone()
            return row[0] if row else None

    @synchronized
    def ingest(self, view, now=None):
        now = time.time() if now is None else now
        sample = view.get('sample')
        self.battery_sessions.ingest(view)
        self.battery_capacity.ingest(view)
        self.energy_usage.ingest(view)
        state = ('online:' + sample['mode']) if view['fresh'] else 'offline'
        changed = [item for item in timeline.observations(view, now)
                   if self.timeline_identities.get(item[0]) != item[1]]
        if changed or state != self.last_state:
            with self.connect() as db:
                timeline.record_observations(db, changed, now)
                if state != self.last_state:
                    db.execute('INSERT INTO events(timestamp,kind,detail) VALUES(?,?,?)',
                               (now, 'connection' if state == 'offline' or self.last_state in (None, 'offline') else 'power', state))
                    db.execute('INSERT OR REPLACE INTO meta VALUES(?,?)', ('state', state))
            self.timeline_identities.update((item[0], item[1]) for item in changed)
            self.last_state = state
        if view['fresh'] and sample['timestamp'] > self.last_ts:
            ts = sample['timestamp']
            values = {k: [v, 1, v, v] for k, v in metrics(sample).items()}
            context = json.dumps(sample_context(sample), sort_keys=True, separators=(',', ':'))
            for resolution in (10, 60):
                key = (resolution, int(ts // resolution * resolution), sample['mode'], context)
                aggregate = self.pending.get(key)
                if aggregate:
                    aggregate['metrics'] = combine(aggregate['metrics'], values)
                    aggregate['count'] += 1
                    aggregate['last'] = ts
                else:
                    self.pending[key] = {'first': ts, 'last': ts, 'count': 1, 'metrics': values}
            self.last_ts = ts
            # A full/unavailable disk must not turn the history queue into an
            # unbounded memory leak. Retain recent buckets and report any loss.
            while len(self.pending) > MAX_PENDING_BUCKETS:
                self.pending.pop(next(iter(self.pending)))
                self.dropped_buckets += 1
        if time.monotonic() - self.last_flush >= 10:
            self.flush()
        if now - self.last_prune >= 3600:
            self.prune(now)
            self.last_prune = now

    @synchronized
    def flush(self):
        with self.connect() as db:
            for (resolution, bucket, mode, context), entry in self.pending.items():
                row = db.execute('SELECT first,last,count,metrics FROM samples WHERE resolution=? AND bucket=? AND mode=? AND context=?',
                                 (resolution, bucket, mode, context)).fetchone()
                values = combine(json.loads(row[3]), entry['metrics']) if row else entry['metrics']
                db.execute('INSERT OR REPLACE INTO samples VALUES(?,?,?,?,?,?,?,?)',
                           (resolution, bucket, min(row[0], entry['first']) if row else entry['first'],
                            max(row[1], entry['last']) if row else entry['last'],
                            (row[2] if row else 0) + entry['count'], mode, json.dumps(values), context))
            self._rollup_daily(db)
            self.battery_sessions.write(db)
            self.battery_capacity.write(db)
            self.energy_usage.write(db)
            db.execute('INSERT OR REPLACE INTO meta VALUES(?,?)', ('last_ts', str(self.last_ts)))
        self.pending.clear()
        self.battery_sessions.committed()
        self.battery_capacity.committed()
        self.energy_usage.committed()
        self.last_flush = time.monotonic()

    @synchronized
    def capacity_reference(self, view):
        return self.battery_capacity.snapshot(view, now=view.get('server_time'))

    @synchronized
    def capacity_archives(self, limit, offset):
        with self.connect() as db:
            return self.battery_capacity.archives(db, limit, offset)

    @synchronized
    def usage_month(self, month, view):
        view = view() if callable(view) else view
        with self.connect() as db:
            result = self.energy_usage.month(db, month, now=view['server_time'])
        result['capture_fresh'] = bool(view.get('fresh'))
        return result

    @synchronized
    def usage_day(self, date, view):
        view = view() if callable(view) else view
        if date is None:
            date = datetime.fromtimestamp(view['server_time'], TZ).date().isoformat()
        with self.connect() as db:
            result = self.energy_usage.day(db, date, now=view['server_time'])
            result['cost'] = usage_analysis.day_cost(result['day'], usage_analysis.tariffs(db))
        result['capture_fresh'] = bool(view.get('fresh'))
        return result

    @synchronized
    def reset_capacity_reference(self, view, expected_epoch_id):
        # HTTP supplies a reader, so freshness is evaluated after acquiring the
        # writer lock, not against a snapshot captured before waiting for it.
        view = view() if callable(view) else view
        observed_ts = self.battery_capacity.state['last_ts']
        requested_ts = (view.get('sample') or {}).get('timestamp')
        if (observed_ts is not None and finite_number(requested_ts)
                and requested_ts < observed_ts):
            raise ValueError('sample_changed')
        current = self.battery_capacity.snapshot(view, now=view.get('server_time'))
        epoch_id = current['epoch']['id'] if current['epoch'] else None
        if expected_epoch_id != epoch_id:
            raise ValueError('reference_changed')
        # Preserve the previous reference if its replacement cannot be committed.
        previous = copy.deepcopy(self.battery_capacity.__dict__)
        try:
            self.battery_capacity.reset(view)
            self.flush()
        except Exception:
            self.battery_capacity.__dict__.clear()
            self.battery_capacity.__dict__.update(previous)
            raise
        return self.battery_capacity.snapshot(view, now=view.get('server_time'))

    @synchronized
    def prune(self, now):
        with self.connect() as db:
            self._rollup_daily(db)
            db.execute('DELETE FROM samples WHERE (resolution=10 AND bucket<?) OR (resolution=60 AND bucket<?)',
                       (now - 7 * 86400, now - 90 * 86400))
            # Keep the oldest UTC day while any part still overlaps the rolling
            # retention window; discarding it early would lose up to one day.
            db.execute('DELETE FROM samples WHERE resolution=? AND bucket+?<=?',
                       (DAY, DAY, now - 365 * DAY))
            db.execute('DELETE FROM events WHERE timestamp<?', (now - 180 * 86400,))
            db.execute('DELETE FROM timeline_events WHERE observed_at<?', (now - 180 * 86400,))
            db.execute("DELETE FROM timeline_notes WHERE event_id NOT IN (SELECT 'legacy-' || id FROM events UNION ALL SELECT 'timeline-' || id FROM timeline_events)")
            self.battery_sessions.prune(db, now)

    def history(self, hours, now=None, retention_age=0):
        now = time.time() if now is None else now
        requested_start = now - hours * 3600
        resolution = 10 if hours <= 24 and retention_age + hours <= 168 else 60 if hours <= 2160 and retention_age + hours <= 2160 else DAY
        stride = max(resolution, math.ceil(hours * 3600 / 1200 / resolution) * resolution)
        start_bucket = math.floor(requested_start / DAY) * DAY if resolution == DAY else requested_start
        cache = self._history_cache if resolution == 60 and hours >= 30 * 24 else None
        guard = self._history_lock if cache is not None else nullcontext()
        result = []
        with guard, self.connect() as db:
            # Re-read one WAL snapshot, including both moving edges. Keep only one
            # output interval of raw JSON and reuse reductions for unchanged input.
            rows = db.execute('SELECT bucket,first,last,count,mode,metrics,context FROM samples WHERE resolution=? AND bucket>=? AND bucket<=? ORDER BY bucket,first',
                              (resolution, start_bucket, now))
            for timestamp, interval in groupby(rows, key=lambda row: int(row[0] // stride * stride)):
                groups = {}
                for _, first, last, count, mode, values, context in interval:
                    key = (mode, context)
                    item = groups.get(key)
                    if item is None:
                        item = groups[key] = {'timestamp': timestamp, 'first': first, 'last': last,
                                              'count': 0, 'mode': mode, 'context': json.loads(context),
                                              'payloads': []}
                    if first < item['first']:
                        item['first'] = first
                    if last > item['last']:
                        item['last'] = last
                    item['count'] += count
                    item['payloads'].append(values)
                for item in groups.values():
                    item['min'], item['max'], item['values'] = _history_metrics(item.pop('payloads'), cache)
                    item['bucket_start'] = timestamp
                    item['bucket_end'] = timestamp + stride
                    item['partial_range'] = timestamp < requested_start or timestamp + stride > now
                    result.append(item)
        return {'resolution_sec': stride, 'requested_start': requested_start, 'requested_end': now,
                'available_start': min((item['first'] for item in result), default=None),
                'available_end': max((item['last'] for item in result), default=None),
                'points': sorted(result, key=lambda item: (item['timestamp'], item['first']))}

    def events(self, limit=100):
        with self.connect() as db:
            return [dict(zip(('timestamp', 'kind', 'detail'), row)) for row in db.execute(
                'SELECT timestamp,kind,detail FROM events ORDER BY id DESC LIMIT ?', (limit,))]

    @synchronized
    def usage_analysis(self, month=None, now=None):
        with self.connect() as db:
            return usage_analysis.analysis(self.energy_usage, db, month, time.time() if now is None else now)

    @synchronized
    def usage_monthly_history(self, now=None):
        with self.connect() as db:
            return usage_analysis.monthly_history(self.energy_usage, db, time.time() if now is None else now)

    @synchronized
    def add_tariff(self, value, now=None):
        with self.connect() as db:
            return usage_analysis.add_tariff(db, value, time.time() if now is None else now)

    @synchronized
    def replace_tariffs(self, value, now=None):
        with self.connect() as db:
            return usage_analysis.replace_tariffs(db, value, time.time() if now is None else now)

    @synchronized
    def timeline(self, limit=100, start=None, end=None):
        with self.connect() as db:
            return timeline.events(db, limit, start, end)

    @synchronized
    def event_note(self, event_id, note):
        with self.connect() as db:
            return timeline.save_note(db, event_id, note, time.time())

    @synchronized
    def record_start(self, now):
        with self.connect() as db:
            timeline.append(db, 'application', '面板应用启动', now, now)

    @synchronized
    def battery_history(self, days, limit=50, now=None, capture_fresh=True, *, grouped=False, cursor=None):
        now = time.time() if now is None else now
        with self.connect() as db:
            return self.battery_sessions.history(db, days, limit, now, capture_fresh, grouped=grouped, cursor=cursor)
