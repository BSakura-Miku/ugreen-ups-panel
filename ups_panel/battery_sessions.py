"""Observed battery-use sessions, independent of polling-time state events."""
from bisect import bisect_right
import json
import re
from uuid import uuid4

from .power import finite_number
from .battery_energy import BatteryEnergy, calibration_rejected, context_changed, evidence, render as render_energy

MAX_GAP_SEC = 10
MAX_GROUP_GAP_SEC = 30
MAX_GROUP_SEGMENTS = 3
LOW_SOC_GROUP_LIMIT = 15
MAX_GROUP_SOC_DROP = 4
STATE_KEY = 'battery_sessions_state'
FIELDS = ('id', 'start_ts', 'end_ts', 'last_ts', 'start_soc', 'end_soc',
          'start_known', 'end_reason', 'sample_count')


def soc(sample):
    value = sample.get('soc')
    return value if finite_number(value) and 0 <= value <= 100 else None


class SessionCursorError(ValueError):
    """The continuation does not identify a valid page of this time range."""


def _parse_cursor(cursor, days, now):
    try:
        cursor_days, cutoff, before, identity = cursor.split(':')
        cutoff, before = float(cutoff), float(before)
        if (cursor_days != str(days) or not 0 <= before <= cutoff <= now
                or not re.fullmatch(r'[0-9a-f]{32}', identity)):
            raise ValueError
    except ValueError:
        raise SessionCursorError('电池供电记录的分页已失效，请返回最新记录。') from None
    return cutoff, (before, identity)


def _record_key(record):
    return record['start_ts'], record['id']


def _compatible_identity(older, newer, energies):
    previous = (energies.get(older['id']) or {}).get('identity') or {}
    current = (energies.get(newer['id']) or {}).get('identity') or {}
    return not context_changed(previous, current)


def _can_group(older, newer, external_times, energies):
    if older['end_reason'] not in ('gap', 'offline') or newer['start_known']:
        return False
    gap = newer['start_ts'] - older['last_ts']
    if not 0 < gap <= MAX_GROUP_GAP_SEC:
        return False
    end, start = older['end_soc'], newer['start_soc']
    if not (finite_number(end) and finite_number(start)
            and 0 <= start <= end <= LOW_SOC_GROUP_LIMIT and end - start <= MAX_GROUP_SOC_DROP):
        return False
    next_external = bisect_right(external_times, older['last_ts'])
    return (next_external == len(external_times) or external_times[next_external] > newer['start_ts']) and _compatible_identity(
        older, newer, energies)


def _display_groups(records, external_times, energies):
    """Group likely low-battery tails for display without rewriting any fragment."""
    groups = []
    for record in reversed(records):
        group = groups[-1] if groups else None
        if (group and group['records'][0]['start_known'] and len(group['records']) < MAX_GROUP_SEGMENTS
                and _can_group(group['records'][-1], record, external_times, energies)):
            group['gap_sec'] += record['start_ts'] - group['records'][-1]['last_ts']
            group['records'].append(record)
        else:
            groups.append({'id': record['id'], 'records': [record], 'gap_sec': 0})
    return list(reversed(groups))


class BatterySessions:
    """Store holds the lock; writes join its aggregate transaction.

    Pending records remain available to readers, and are only cleared after a
    successful commit. Persistent sample time/mode allow a short restart to
    continue an observed session without counting another start.
    """
    def __init__(self, db):
        db.execute('''CREATE TABLE IF NOT EXISTS battery_sessions (
            id TEXT PRIMARY KEY, start_ts REAL NOT NULL, end_ts REAL,
            last_ts REAL NOT NULL, start_soc REAL, end_soc REAL,
            start_known INTEGER NOT NULL, end_reason TEXT, sample_count INTEGER NOT NULL)''')
        db.execute('CREATE INDEX IF NOT EXISTS battery_sessions_start ON battery_sessions(start_ts)')
        saved = db.execute('SELECT value FROM meta WHERE key=?', (STATE_KEY,)).fetchone()
        self.state = json.loads(saved[0]) if saved else {
            'last_ts': None, 'last_mode': None, 'active_id': None, 'recording_since': None}
        self.pending = {}
        self.active = None
        if self.state['active_id']:
            row = db.execute('SELECT * FROM battery_sessions WHERE id=?', (self.state['active_id'],)).fetchone()
            if row:
                self.active = dict(zip(FIELDS, row))
            else:
                self.state['active_id'] = None
                self.state['last_mode'] = None
        self.energy = BatteryEnergy(db)
        self._energy_continuity = self.energy.restore(db, self.active, self.state)

    def interrupt(self, reason, energy_reason=None):
        self.energy.close(energy_reason, self.active if energy_reason == 'continuity_lost' else None)
        if self.active is not None:
            self.active['end_reason'] = reason
            self.pending[self.active['id']] = dict(self.active)
            self.active = None
            self.state['active_id'] = None
        self.state['last_mode'] = None
        self._energy_continuity = True

    def ingest(self, view):
        if not view.get('fresh') or not isinstance(view.get('sample'), dict):
            self.interrupt('offline')
            return
        # Re-reading a timestamp after calibration was rejected must revoke its
        # integration anchor, even though raw session samples remain deduped.
        if calibration_rejected(view):
            self.energy.break_anchor('invalid_basis')
        sample = view['sample']
        ts = sample.get('timestamp')
        if not finite_number(ts) or ts < 0:
            self.interrupt('unknown')
            return
        previous_ts = self.state['last_ts']
        # A stale duplicate must not create a transition or revive continuity.
        if previous_ts is not None and ts <= previous_ts:
            if ts < previous_ts:
                self.energy.break_anchor('timestamp_rollback')
            return
        if self.state['recording_since'] is None:
            self.state['recording_since'] = ts
        if self.active is not None and not self._energy_continuity:
            self.interrupt('context_changed', 'continuity_lost')
        if previous_ts is not None and ts - previous_ts > MAX_GAP_SEC:
            self.interrupt('gap')
        previous_mode = self.state['last_mode']
        mode = sample.get('mode')
        self.state['last_ts'] = ts
        if mode not in ('battery', 'online', 'charging'):
            self.interrupt('unknown')
            return
        identity, basis, energy_reason = evidence(view)
        if self.energy.active is not None and context_changed(self.energy.active['identity'], identity):
            self.interrupt('context_changed', 'context_changed')
            previous_mode = None
        if mode == 'battery':
            if self.active is None:
                self.active = {
                    'id': uuid4().hex, 'start_ts': ts, 'end_ts': None, 'last_ts': ts,
                    'start_soc': soc(sample), 'end_soc': soc(sample),
                    'start_known': previous_mode in ('online', 'charging'),
                    'end_reason': None, 'sample_count': 1}
                self.state['active_id'] = self.active['id']
                self.energy.start(self.active, view, identity, basis, energy_reason)
            else:
                self.active.update(last_ts=ts, end_soc=soc(sample),
                                   sample_count=self.active['sample_count'] + 1)
                self.energy.ingest(self.active, view, identity, basis, energy_reason)
            self.pending[self.active['id']] = dict(self.active)
        elif self.active is not None:
            self.active.update(end_ts=ts, end_soc=soc(sample), end_reason='external')
            self.pending[self.active['id']] = dict(self.active)
            self.energy.close()
            self.active = None
            self.state['active_id'] = None
        self.state['last_mode'] = mode

    def write(self, db):
        for record in self.pending.values():
            db.execute('INSERT OR REPLACE INTO battery_sessions VALUES(?,?,?,?,?,?,?,?,?)',
                       tuple(record[key] for key in FIELDS))
        db.execute('INSERT OR REPLACE INTO meta VALUES(?,?)', (STATE_KEY, json.dumps(self.state)))
        self.energy.write(db)

    def committed(self):
        self.pending.clear()
        self.energy.committed()

    @staticmethod
    def prune(db, now):
        db.execute('''DELETE FROM battery_sessions WHERE end_reason IS NOT NULL
                      AND COALESCE(end_ts,last_ts) < ?''', (now - 365 * 86400,))
        BatteryEnergy.prune(db)

    def history(self, db, days, limit, now, capture_fresh, *, grouped=False, cursor=None):
        before = None
        if cursor is not None:
            if not grouped:
                raise SessionCursorError('分页需要启用供电记录分组。')
            now, before = _parse_cursor(cursor, days, now)
        start = now - days * 86400
        rows = db.execute('''SELECT * FROM battery_sessions
                             WHERE COALESCE(end_ts,last_ts)>=? AND start_ts<=?''', (start, now))
        records = {row[0]: dict(zip(FIELDS, row)) for row in rows}
        records.update({key: dict(value) for key, value in self.pending.items()})
        energies = self.energy.history(db, start, now)
        result = []
        summary = {'confirmed_starts': 0, 'complete_count': 0, 'incomplete_count': 0,
                   'ongoing_count': 0, 'observed_duration_sec': 0,
                   'complete_duration_sec': 0, 'soc_drop_pp': None, 'soc_records': 0}
        for item in records.values():
            end = item['end_ts'] if item['end_ts'] is not None else item['last_ts']
            if end < start or item['start_ts'] > now:
                continue
            item['start_known'] = bool(item['start_known'])
            # A reader may see the collector stop before the writer's next poll.
            # Mark the active fragment interrupted in this response immediately;
            # persistence happens through normal ingest, never by a GET request.
            if item['end_reason'] is None and (not capture_fresh or now - item['last_ts'] > MAX_GAP_SEC):
                item['end_reason'] = 'offline' if not capture_fresh else 'gap'
            complete = item['start_known'] and item['end_reason'] == 'external'
            item['status'] = 'complete' if complete else 'ongoing' if item['end_reason'] is None else 'incomplete'
            item['observed_duration_sec'] = max(0, end - item['start_ts'])
            item['duration_sec'] = item['observed_duration_sec'] if complete else None
            item['soc_drop_pp'] = (round(item['start_soc'] - item['end_soc'], 4)
                                   if item['start_soc'] is not None and item['end_soc'] is not None else None)
            item['overlaps_boundary'] = item['start_ts'] < start or end > now
            item['energy'] = render_energy(energies.get(item['id']), item)
            summary[item['status'] + '_count'] += 1
            if item['start_known'] and start <= item['start_ts'] <= now:
                summary['confirmed_starts'] += 1
            summary['observed_duration_sec'] += max(0, min(end, now) - max(item['start_ts'], start))
            if complete and not item['overlaps_boundary']:
                summary['complete_duration_sec'] += item['observed_duration_sec']
                if item['soc_drop_pp'] is not None:
                    summary['soc_drop_pp'] = (summary['soc_drop_pp'] or 0) + item['soc_drop_pp']
                    summary['soc_records'] += 1
            result.append(item)
        if summary['soc_drop_pp'] is not None:
            summary['soc_drop_pp'] = round(summary['soc_drop_pp'], 4)
        result.sort(key=_record_key, reverse=True)
        response = {'schema': 1, 'requested_start': start, 'requested_end': now,
                    'recording_since': self.state['recording_since'], 'capture_fresh': bool(capture_fresh),
                    'summary': summary, 'records': result[:limit], 'total_records': len(result),
                    'has_more': len(result) > limit}
        if not grouped:
            return response
        external_times = [row[0] for row in db.execute('''SELECT timestamp FROM events
            WHERE timestamp BETWEEN ? AND ? AND detail IN ('online:online', 'online:charging')
            ORDER BY timestamp''', (start - MAX_GROUP_GAP_SEC, now))]
        groups = _display_groups(result, external_times, energies)
        available = groups if before is None else [group for group in groups if _record_key(group['records'][0]) < before]
        page = available[:limit]
        next_cursor = None
        if len(available) > limit:
            stamp, identity = _record_key(page[-1]['records'][0])
            next_cursor = f'{days}:{now!r}:{stamp!r}:{identity}'
        response.update(groups=page, total_groups=len(groups), has_more=next_cursor is not None, next_cursor=next_cursor,
                        latest_confirmed_start=next((item['start_ts'] for item in result
                                                     if item['start_known'] and item['start_ts'] >= start), None),
                        records=[item for group in page for item in reversed(group['records'])])
        return response
