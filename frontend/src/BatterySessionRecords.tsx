import { useEffect, useRef, useState } from 'react';
import BatterySessionEnergy from './BatterySessionEnergy';
import EventTimeline from './EventTimeline';
import SessionTrend from './SessionTrend';
import { readJson, startVisiblePolling } from './readPolling';
import type { BatterySession, BatterySessions } from './types';
import './battery-sessions.css';

type SessionGroup = { id: string; records: [BatterySession, ...BatterySession[]]; gap_sec: number };
type SessionPage = BatterySessions & {
  groups: SessionGroup[];
  total_groups: number;
  next_cursor: string | null;
  latest_confirmed_start: number | null;
};

const ranges = [
  { days: 7, label: '7 天' }, { days: 30, label: '30 天' }, { days: 90, label: '90 天' },
  { days: 180, label: '半年', title: '最近 180 天' }, { days: 365, label: '1 年', title: '最近 365 天' },
];
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const stamp = (timestamp: number) => new Date(timestamp * 1000).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
const number = (value: number | null) => finite(value) ? value.toFixed(1) : '—';
const socLabel = (value: number | null) => finite(value) ? `${number(value).replace(/\.0$/, '')}%` : '—';

function durationLabel(seconds: number | null) {
  if (!finite(seconds)) return '—';
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const clock = [Math.floor(total / 3600) % 24, Math.floor(total / 60) % 60, total % 60].map(value => String(value).padStart(2, '0')).join(':');
  return `${days ? `${days} 天 ` : ''}${clock}`;
}

function SessionTime({ timestamp }: { timestamp: number }) {
  const date = new Date(timestamp * 1000);
  return <time className="session-time" dateTime={date.toISOString()}><span>{date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })}</span><span>{date.toLocaleTimeString('zh-CN', { hour12: false })}</span></time>;
}

function SessionStatus({ record, fresh }: { record: BatterySession; fresh: boolean }) {
  const endNote = record.end_reason === 'offline' ? '采集中断' : record.end_reason === 'gap' ? '记录间断' : record.end_reason === 'context_changed' ? '设备或校准变化' : record.end_reason && record.end_reason !== 'external' ? '结束原因未确认' : '';
  const singlePoint = record.status === 'incomplete' && record.observed_duration_sec === 0;
  const status = singlePoint ? '单点观测' : record.status === 'complete' ? '完整' : record.status === 'ongoing' ? fresh ? '记录中' : '最后记录中' : '不完整';
  return <div className="session-statuses"><span className={`session-status ${record.status}`}>{status}</span>{!record.start_known && <span className="session-quality">缺失起点</span>}{endNote && <span className="session-quality">{endNote}</span>}{record.overlaps_boundary && <span className="session-quality">跨越范围边界</span>}</div>;
}

function SessionDetails({ record }: { record: BatterySession }) {
  return <div className="session-detail"><dl><div><dt>开始观测</dt><dd><SessionTime timestamp={record.start_ts}/>{!record.start_known && <small>实际切入时间未知</small>}</dd></div><div><dt>结束 / 最近观测</dt><dd><SessionTime timestamp={record.end_ts ?? record.last_ts}/></dd></div><div><dt>电量净下降</dt><dd>{number(record.soc_drop_pp)} 个百分点</dd></div></dl>
    <BatterySessionEnergy energy={record.energy}/>
    {record.observed_duration_sec > 0 && <SessionTrend record={record}/>}
    <EventTimeline window={{ start: Math.max(0, record.start_ts - 60), end: (record.end_ts ?? record.last_ts) + 60 }}/>
  </div>;
}

function SessionGroupCard({ group, fresh, open, toggle }: { group: SessionGroup; fresh: boolean; open: boolean; toggle: () => void }) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const first = group.records[0], last = group.records.at(-1) ?? first;
  const grouped = group.records.length > 1;
  const duration = grouped ? group.records.reduce((sum, part) => sum + part.observed_duration_sec, 0)
    : first.status === 'complete' ? first.duration_sec : first.observed_duration_sec;
  return <details className="session-record" open={open}>
    <summary onClick={event => { event.preventDefault(); toggle(); }}><span>{stamp(first.start_ts)}</span><strong>{durationLabel(duration)}</strong><span>{socLabel(first.start_soc)} → {socLabel(last.end_soc)}</span>
      {grouped ? <div className="session-statuses"><span className="session-status incomplete">疑似同一次停电</span><span className="session-quality">{group.records.length} 个片段</span></div> : <SessionStatus record={first} fresh={fresh}/>}
    </summary>
    {open && (grouped ? <div className="session-group-detail">
      <p>观测断档共约 {Math.round(group.gap_sec)} 秒。上方时长仅计已观测片段，各片段的电量和放电估算单独保留。</p>
      <div className="session-fragments">{group.records.map(record => <details className="session-fragment" key={record.id} open={expanded === record.id}>
        <summary onClick={event => { event.preventDefault(); setExpanded(value => value === record.id ? null : record.id); }}>
          <span>{stamp(record.start_ts)} · {socLabel(record.start_soc)} → {socLabel(record.end_soc)}</span>
          <SessionStatus record={record} fresh={fresh}/>
        </summary>
        {expanded === record.id && <SessionDetails record={record}/>}
      </details>)}</div>
    </div> : <SessionDetails record={first}/>)}
  </details>;
}

async function readPage(days: number, signal: AbortSignal, cursor?: string) {
  const query = new URLSearchParams({ days: String(days), limit: '50', grouped: 'true' });
  if (cursor) query.set('cursor', cursor);
  const page = await readJson<SessionPage>(`/api/battery-sessions?${query}`, signal);
  if (page.schema !== 1 || !Array.isArray(page.groups) || page.groups.some(group => !Array.isArray(group.records) || group.records.length < 1)) throw new Error('供电记录暂不可读取');
  return page;
}

export default function BatterySessionRecords({ days, onDaysChange }: { days: number; onDaysChange: (days: number) => void }) {
  const [data, setData] = useState<SessionPage | null>(null);
  const [older, setOlder] = useState<SessionGroup[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [error, setError] = useState(false);
  const [pageError, setPageError] = useState(false);
  const frozen = useRef(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (browsing) return;
    return startVisiblePolling(async signal => {
      try {
        const next = await readPage(days, signal);
        if (!signal.aborted && !frozen.current) { setData(next); setCursor(next.next_cursor); setError(false); }
      } catch { if (!signal.aborted && !frozen.current) setError(true); }
      finally { if (!signal.aborted && !frozen.current) setLoading(false); }
    }, () => 10000);
  }, [browsing, days]);

  async function loadMore() {
    if (!cursor || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    frozen.current = true;
    setBrowsing(true); setLoadingMore(true); setPageError(false);
    try {
      const page = await readPage(days, controller.signal, cursor);
      if (!controller.signal.aborted) { setOlder(current => [...current, ...page.groups]); setCursor(page.next_cursor); }
    } catch { if (!controller.signal.aborted) setPageError(true); }
    finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setLoadingMore(false);
    }
  }

  function returnLatest() {
    request.current?.abort(); request.current = null;
    frozen.current = false;
    setBrowsing(false); setLoadingMore(false); setPageError(false); setOlder([]); setSelected(null); setLoading(true);
  }

  const summary = data?.summary;
  const groups = [...(data?.groups ?? []), ...older];
  return <article className={`panel battery-sessions ${groups.length ? 'has-records' : ''}`} aria-labelledby="battery-sessions-heading">
    <div className="panel-heading"><div><h3 id="battery-sessions-heading">电池供电记录</h3><p>供电切换、时长与能量估算 · 独立时间范围</p></div></div>
    <div className="range session-range" role="group" aria-label="电池供电记录时间范围">{ranges.map(range => <button key={range.days} type="button" title={range.title} aria-pressed={days === range.days} className={days === range.days ? 'active' : ''} onClick={() => onDaysChange(range.days)}>{range.label}</button>)}</div>
    {loading ? <p className="session-empty" role="status">正在加载电池供电记录…</p> : <>
      {error && <p className="notice" role="status">电池供电记录查询暂不可用，将自动重试。{data ? ' 以下保留最近返回的结果。' : ''}</p>}
      {data && summary && <>
        <div className="session-summary">
          <div><span>已确认切入次数</span><strong>{summary.confirmed_starts}<small>次</small></strong><p>范围内确认观察到外部供电切入电池供电</p></div>
          <div><span>已观测供电时长</span><strong>{durationLabel(summary.observed_duration_sec)}</strong><p>仅计范围内已观测的时段 · 时:分:秒</p></div>
          <div><span>最近一次确认切入</span><strong className="session-latest">{finite(data.latest_confirmed_start) ? stamp(data.latest_confirmed_start) : '暂无记录'}</strong><p>按所选范围统计</p></div>
        </div>
        <div className="session-summary-details"><span>完整 {summary.complete_count} 条</span><span>不完整片段 {summary.incomplete_count} 条</span><span>记录中 {summary.ongoing_count} 条</span></div>
        <details className="session-scope"><summary>统计范围与记录方式</summary>
          <p>完整记录电量净下降合计 {number(summary.soc_drop_pp)} 个百分点，来自 {summary.soc_records} 条记录。切入次数只计确认观测到的供电切换。</p>
          <p>{finite(data.recording_since) ? `开始记录于 ${stamp(data.recording_since)}（本地时间）。` : '收到有效采集数据后自动开始记录。'}</p>
          <p>短暂中断前后电量保持在低位并继续下降时，相邻片段可能归入同一张卡片。统计仍以各个原始片段为准，断档时长和 Wh 不补算。</p>
          <p>跨越边界的卡片保留各段观测，汇总时长只计所选范围。每个片段的能量覆盖率以该片段首末电池供电样本的时间差为分母。</p>
        </details>
        {!data.capture_fresh && <p className="session-capture-note">采集暂不可用，时长、电量与能量仅截至最后一次记录。</p>}
        {groups.length ? <>
          <p className="session-record-count">显示 {groups.length} / {data.total_groups} 组 · 共 {data.total_records} 个原始片段</p>
          <div className="session-cards">{groups.map(group => <SessionGroupCard group={group} key={group.id} fresh={data.capture_fresh && !error && !browsing} open={selected === group.id} toggle={() => setSelected(value => value === group.id ? null : group.id)}/>)}</div>
          <div className="session-page-controls">
            {cursor && <button type="button" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? '正在加载…' : pageError ? '重试加载' : '加载更多'}</button>}
            {browsing && <button type="button" onClick={returnLatest}>返回最新记录</button>}
          </div>
          {pageError && <p className="session-capture-note" role="status">较早记录未能读取，可以重试或返回最新记录。</p>}
        </> : <p className="session-empty">所选范围内暂无电池供电记录。</p>}
      </>}
    </>}
  </article>;
}
