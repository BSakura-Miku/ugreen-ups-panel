import json
import pytest
from ups_panel.stall_observer import EvidenceWindow, process, reasons
from ups_panel.update_client import UpdateClient, UpdateError


def row(t=100, **extra):
    return dict(wall=t, mono=t, heartbeat=t, sample_time=t, collector={'pid': 1, 'start_ticks': 2}, **extra)


def test_evidence_distinguishes_clock_snapshot_usb_and_writer():
    assert reasons(row()) == []
    current = row(111, api={'last_success': 98}, usb={'accepted_mono': 97})
    current['sample_time'] = 98
    assert set(reasons(current, row())) == {'sample_time_stale', 'writer_stale', 'usb_completion_gap'}
    current = row(90)
    current['mono'] = 101
    assert reasons(current, row()) == ['wall_clock_changed']


def test_bounded_triggered_evidence_keeps_before_and_after_and_retention(tmp_path):
    window = EvidenceWindow(tmp_path, before=2, after=1, cooldown=0, max_files=2)
    for t in range(100, 104):
        window.ingest(row(t))
    assert not list(tmp_path.iterdir())
    for t in range(104, 110):
        current = row(t)
        current['heartbeat'] = 1
        window.ingest(current)
    files = list(tmp_path.glob('stall-*.json'))
    assert len(files) == 2
    for file in files:
        data = json.loads(file.read_text())
        assert len(data['rows']) == 4
        assert file.stat().st_mode & 0o777 == 0o600


def test_usb_drop_only_triggers_when_counter_increases(tmp_path):
    window = EvidenceWindow(tmp_path, before=0, after=1, cooldown=0)
    for t, dropped in [(100, 0), (101, 8), (102, 8), (103, 8)]:
        window.ingest(row(t, usb={'dropped': dropped, 'accepted_kernel_ts': t}))
    evidence, = tmp_path.glob('stall-*.json')
    trigger, after = json.loads(evidence.read_text())['rows']
    assert trigger['reasons'] == ['usb_observer_incomplete']
    assert trigger['observer_dropped_delta'] == 8
    assert after['reasons'] == []


def test_over_budget_evidence_drops_detail_keeps_trigger_and_continues(tmp_path):
    window = EvidenceWindow(tmp_path, before=2, after=1, cooldown=0, max_bytes=450)
    for t in range(100, 104):
        tick = row(t, usb_events=[{'kernel_sec': 1}] * 128)
        if t == 102:
            tick['heartbeat'] = 1
        window.ingest(tick)
    evidence, = tmp_path.glob('stall-*.json')
    assert evidence.stat().st_size <= 450
    data = json.loads(evidence.read_text())
    assert data['truncated'] and window.truncated_evidence == 1
    assert any(tick['reasons'] == ['heartbeat_stale'] for tick in data['rows'])
    assert not any('usb_events' in tick for tick in data['rows'])
    window.ingest(row(104))
    assert window.write_failures == 0


@pytest.mark.parametrize('membership,mount,counter', [
    ('0::/usscope', '', 'throttled_usec 1700'),
    ('3:cpu,cpuacct:/usscope', 'cpu,cpuacct', 'throttled_time 1700000'),
])
def test_proc_counters_include_optional_cgroup_and_wait_channel(tmp_path, membership, mount, counter):
    proc, cgroups = tmp_path / 'proc', tmp_path / 'cgroup'
    target = proc / '7'
    target.mkdir(parents=True)
    (target / 'stat').write_text('7 (sample name) S ' + ' '.join(['1'] * 19))
    (target / 'wchan').write_text('do_select\n')
    (target / 'cgroup').write_text(membership)
    group = cgroups / mount / 'usscope'
    group.mkdir(parents=True)
    (group / 'cpu.stat').write_text(f'nr_throttled 3\n{counter}\nother 12\n')
    report = process(7, proc, cgroups)
    assert report['state'] == 'S' and report['start_ticks'] == 1
    assert report['wchan'] == 'do_select'
    assert report['cpu_stat'] == {'nr_throttled': 3, 'throttled_usec': 1700}
    assert 'usscope' not in json.dumps(report)


@pytest.mark.parametrize('error,reason,availability', [
    (FileNotFoundError, 'endpoint_missing', 'not_installed'),
    (PermissionError, 'permission_denied', 'unreachable'),
    (ConnectionRefusedError, 'connection_refused', 'unreachable'),
    (TimeoutError, 'timeout', 'unreachable'),
    (OSError, 'connection_failed', 'unreachable'),
])
def test_connection_errors_are_sanitized_and_do_not_claim_host_absence(monkeypatch, error, reason, availability):
    def fail(*args):
        raise error('private path and credentials')
    monkeypatch.setattr('ups_panel.update_client.socket.socket', fail)
    result = UpdateClient().request()
    assert result['connection_reason'] == reason
    assert result['availability'] == availability
    assert result['installation_status'] == 'unknown'
    assert 'private' not in json.dumps(result)
    with pytest.raises(UpdateError, match='宿主更新服务'):
        UpdateClient().request('check')
