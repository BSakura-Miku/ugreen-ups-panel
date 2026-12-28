import { useEffect, useRef, useState } from 'react';
import { ChevronDown, Gauge, RotateCcw } from 'lucide-react';
import { readJson, startVisiblePolling } from './readPolling';
import { energyCoverageLabel } from './batteryDisplay';
import { capacityComparisonValues, capacityDate, capacityIndexLabel, capacityNumber, capacityPresentation, capacityReasonLabel, parseBatteryCapacityReport } from './batteryCapacityDisplay';
import type { BatteryCapacityReport } from './batteryCapacityDisplay';
import './battery-capacity.css';

async function capacityRequest(signal: AbortSignal, body?: { expected_epoch_id: string | number | null }): Promise<BatteryCapacityReport> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(body ? '/api/battery-capacity/reset' : '/api/battery-capacity', {
      method: body ? 'POST' : 'GET', cache: 'no-store', mode: 'same-origin', redirect: 'error', signal: controller.signal,
      ...(body ? { headers: { 'content-type': 'application/json', 'x-ups-capacity': '1' }, body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) throw new Error(response.status === 409 ? 'reference_changed' : response.status === 503 ? 'save_unavailable' : 'request_failed');
    const report = parseBatteryCapacityReport(await response.json());
    if (!report) throw new Error('invalid_report');
    return report;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

type CapacityArchive = {
  id: string;
  activated_at: number;
  archived_at: number;
  baseline: { end_ts: number; estimate_wh: number; avg_power_w: number } | null;
  comparison: { sample_count: number; index_pct: number; latest_end_ts: number } | null;
};
type CapacityArchives = { schema: 1; records: CapacityArchive[]; next_offset: number | null };

function CapacityArchiveList() {
  const [rows, setRows] = useState<CapacityArchive[]>([]);
  const [next, setNext] = useState<number | null>(0);
  const [pending, setPending] = useState(true);
  const [failed, setFailed] = useState(false);
  const active = useRef<AbortController | null>(null);

  async function read(offset: number) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPending(true); setFailed(false);
    try {
      const result = await readJson<CapacityArchives>(`/api/battery-capacity/archives?limit=12&offset=${offset}`, controller.signal);
      if (result.schema !== 1 || !Array.isArray(result.records)) throw new Error('Invalid capacity archive');
      if (!controller.signal.aborted) {
        setRows(current => offset === 0 ? result.records : [...current, ...result.records.filter(row => !current.some(saved => saved.id === row.id))]);
        setNext(result.next_offset);
      }
    } catch { if (!controller.signal.aborted) setFailed(true); }
    finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  useEffect(() => {
    void read(0);
    return () => { active.current?.abort(); active.current = null; };
  }, []);

  return <div className="capacity-history">
    {rows.length > 0 && <><p>每个阶段以自己的基线为 100%。对照不同阶段时可参考基线 Wh 和平均负载。</p>
      <div className="capacity-history-table" tabIndex={0} role="region" aria-label="容量基线归档表"><table>
        <thead><tr><th scope="col">阶段</th><th scope="col">基线日期</th><th scope="col">基线能量 · 平均负载</th><th scope="col">归档时指数</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <td>{capacityDate(row.activated_at)}<small>归档于 {capacityDate(row.archived_at)}</small></td>
          <td>{row.baseline ? capacityDate(row.baseline.end_ts) : '未建立'}</td>
          <td>{row.baseline ? `${capacityNumber(row.baseline.estimate_wh, 3)} Wh · ${capacityNumber(row.baseline.avg_power_w, 2)} W` : '—'}</td>
          <td>{row.comparison ? <>{capacityIndexLabel(row.comparison.index_pct)}%<small>{row.comparison.sample_count} 次匹配</small></> : '—'}</td>
        </tr>)}</tbody>
      </table></div></>}
    {pending ? <p role="status">正在读取归档…</p> : failed ? <p role="status">容量归档暂时无法读取。</p> : rows.length === 0 ? <p>暂无已归档的容量参考。</p> : null}
    {!pending && next !== null && <button type="button" className="capacity-history-control" onClick={() => void read(next)}>{failed ? '重试读取' : '加载更多归档'}</button>}
  </div>;
}

function CapacityRecent({ rows }: { rows: BatteryCapacityReport['recent'] }) {
  return <details className="capacity-details capacity-observations"><summary>放电记录 · {rows.length} 条 <ChevronDown size={14}/></summary>
    <div className="capacity-history"><p>以下为已完成的 90%→80% 区间。未匹配样本可供核对，指数仍按匹配记录计算。</p>
      {rows.length > 0 ? <div className="capacity-history-table" tabIndex={0} role="region" aria-label="近期放电候选表"><table>
        <thead><tr><th scope="col">结束时间</th><th scope="col">估算能量</th><th scope="col">平均负载</th><th scope="col">覆盖率</th><th scope="col">判定</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}><td>{capacityDate(row.end_ts)}</td><td>{capacityNumber(row.estimate_wh, 3)} Wh</td><td>{capacityNumber(row.avg_power_w, 2)} W</td><td>{energyCoverageLabel(row.coverage_ratio)}</td><td>{row.accepted ? '匹配基线' : capacityReasonLabel(row.reason) ?? '未匹配'}</td></tr>)}</tbody>
      </table></div> : <p>暂无完整候选记录。</p>}
    </div>
  </details>;
}

export default function BatteryCapacityCard() {
  const [report, setReport] = useState<BatteryCapacityReport | null>(null);
  const [readError, setReadError] = useState(false);
  const [resetIntent, setResetIntent] = useState<{ epochId: string | number | null } | null>(null);
  const [resetPending, setResetPending] = useState(false);
  const [resetMessage, setResetMessage] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [showArchives, setShowArchives] = useState(false);
  const epoch = useRef(0);
  const mutation = useRef<AbortController | null>(null);

  useEffect(() => () => { epoch.current++; mutation.current?.abort(); }, []);
  useEffect(() => startVisiblePolling(async signal => {
    if (mutation.current) return;
    const generation = epoch.current;
    try {
      const next = await capacityRequest(signal);
      if (!signal.aborted && generation === epoch.current) { setReport(next); setReadError(false); }
    } catch {
      if (!signal.aborted && generation === epoch.current) { setReadError(true); setResetIntent(null); }
    }
  }, () => 10000), [refresh]);

  async function resetReference() {
    if (!resetReady || mutation.current || !report || !resetIntent) return;
    const controller = new AbortController();
    mutation.current = controller;
    epoch.current++;
    setResetPending(true); setResetMessage('');
    try {
      const next = await capacityRequest(controller.signal, { expected_epoch_id: resetIntent.epochId });
      if (!controller.signal.aborted) {
        setReport(next); setReadError(false); setResetIntent(null);
        setResetMessage('新的参考起点已保存，等待后续 90%→80% 的完整记录。');
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        setResetIntent(null);
        setResetMessage(error instanceof Error && error.message === 'reference_changed'
          ? '参考状态已变化或当前采样不可用，正在刷新；本次未重试重建。'
          : error instanceof Error && error.message === 'save_unavailable'
            ? '新参考暂时无法保存，原参考仍保留。'
            : '未能确认重建结果，正在重新读取参考状态；本次不会自动重试。');
      }
    } finally {
      if (mutation.current === controller) mutation.current = null;
      if (!controller.signal.aborted) { setResetPending(false); setRefresh(value => value + 1); }
    }
  }

  const visibleReport = readError ? null : report;
  const view = capacityPresentation(visibleReport, readError);
  const comparison = capacityComparisonValues(visibleReport);
  const blocked = !visibleReport || ['not_configured', 'incompatible'].includes(visibleReport.status) || visibleReport.reason === 'invalid_basis';
  const accumulating = !!visibleReport && !blocked && view.sampleCount < 3;
  const baseline = blocked ? null : visibleReport.baseline;
  const progress = view.showProgress ? visibleReport?.progress : null;
  const showAdvice = blocked || view.historical || !baseline ||
    (visibleReport?.reason && !['waiting_start', 'waiting_external'].includes(visibleReport.reason));
  const resetReady = !!visibleReport?.current_basis && visibleReport.capture_fresh && visibleReport.reason !== 'stale' && !resetPending;
  const observationLabel = view.historical ? '上次观测' : view.isBaseline ? '基线记录' : '最近比较';

  return <article className={`panel battery-capacity capacity-tone-${view.tone}`} aria-labelledby="battery-capacity-heading">
    <div className="panel-heading capacity-heading"><div><h3 id="battery-capacity-heading"><Gauge size={18}/>相对容量</h3>
      <p>{visibleReport?.epoch ? <>参考起点 · {capacityDate(visibleReport.epoch.activated_at)}</> : readError ? '等待参考服务恢复' : '当前校准阶段'}</p>
    </div><span className={`capacity-state ${view.tone}`}>{view.historical ? '历史记录' : view.label}</span></div>
    <div className="capacity-body">
      <div className="capacity-index">
        <span>{accumulating ? '已匹配放电' : view.historical ? '上次相对容量' : '相对校准基线'}</span>
        {accumulating ? <strong className="capacity-collecting">{view.sampleCount} / 3</strong>
          : <strong>{capacityIndexLabel(view.index)}{view.index !== null && <small>%</small>}</strong>}
        {accumulating && view.index !== null && <p>{view.isBaseline ? '校准基线 100%' : `初步参考 ${capacityIndexLabel(view.index)}%`}</p>}
      </div>
      <div className="capacity-observation">
        <div className="capacity-section-label">
          <h4>90% → 80% 放电区间</h4>
          {!accumulating && !blocked && <span>已匹配 {view.sampleCount} 次</span>}
        </div>
        {progress && <>
          <progress value={progress.completed_pp} max={10} aria-label="本轮 90% 至 80% 连续放电观察进度" />
          <div className="capacity-progress-label"><span>已记录 {capacityNumber(progress.completed_pp, 0)} / 10 个百分点</span><span>当前 {capacityNumber(progress.current_soc, 0)}%</span></div>
        </>}
        {showAdvice && <p className="capacity-advice">{view.advice}</p>}
      </div>
      <dl className="capacity-values"><div><dt>固定基线</dt><dd><strong>{capacityNumber(baseline?.estimate_wh, 2)} <small>Wh</small></strong><span>平均负载 {capacityNumber(baseline?.avg_power_w)} W</span></dd></div>
        <div><dt>{comparison ? `最近 ${comparison.count} 次中位数` : '近期中位数'}</dt><dd><strong>{capacityNumber(comparison?.estimateWh, 2)} <small>Wh</small></strong><span>负载中位数 {capacityNumber(comparison?.avgPowerW)} W</span></dd></div>
      </dl>
    </div>
    <div className="capacity-timestamps"><span>{view.observationTimestamp ? <>{observationLabel} · {capacityDate(view.observationTimestamp)}</> : readError ? '参考记录 · 暂不可用' : '完整区间 · 尚未记录'}</span>
      {visibleReport?.sample_timestamp && <span>{view.historical ? '最后采样' : '采样截至'} · {capacityDate(visibleReport.sample_timestamp)}</span>}</div>
    {visibleReport && <CapacityRecent rows={visibleReport.recent}/>}
    <details className="capacity-details capacity-observations" onToggle={event => setShowArchives(event.currentTarget.open)}>
      <summary>历史基线 <ChevronDown size={14}/></summary>
      {showArchives && <CapacityArchiveList key={report?.epoch?.id ?? 'archived'}/>}
    </details>
    <details className="capacity-details"><summary>计算说明 <ChevronDown size={14}/></summary>
      <p>本阶段首次合格放电为基线。取最近三次匹配放电量的中位数与基线相比，不足三次仅作初步参考。</p>
      <p>只比较同一设备、同一校准配置下的完整区间，平均负载偏差须在 ±{capacityNumber((visibleReport?.criteria.load_tolerance ?? .1) * 100, 0)}% 内。相对容量不代表出厂健康度（SOH）。</p>
      <div className="capacity-reset-area">
        {!resetIntent ? <><button className="capacity-reset-button" type="button" disabled={!resetReady} onClick={() => { setResetIntent({ epochId: visibleReport?.epoch?.id ?? null }); setResetMessage(''); }}><RotateCcw size={13}/>重新建立参考</button><span>更换电池或校准依据后，可设定新的参考起点。</span></>
          : <div className="capacity-reset-confirmation"><p>将当前参考归档保留，并从现在重新收集 90%→80% 的完整记录。新基线建立前，主指数显示为「—」。</p><div><button type="button" className="capacity-reset-confirm" disabled={!resetReady} onClick={() => void resetReference()}>{resetPending ? '正在保存…' : '确认重新建立'}</button><button type="button" className="capacity-reset-cancel" disabled={resetPending} onClick={() => setResetIntent(null)}>取消</button></div></div>}
      </div>
      {resetMessage && <p className="capacity-reset-message" role="status">{resetMessage}</p>}
    </details>
  </article>;
}
