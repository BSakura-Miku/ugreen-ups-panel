import React, { lazy, Suspense, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, AlertTriangle, ArrowDownToLine, BatteryCharging, ChevronRight, ShieldCheck, SlidersHorizontal, Zap } from 'lucide-react';
import type { History, LiveView, Sample } from './types';
import CalibrationSettings from './CalibrationSettings';
import EventTimeline from './EventTimeline';
import { calibrationEstimateIssue, calibrationLabel } from './calibrationState';
import CellBalanceCard from './CellBalanceCard';
import BatteryCapacityCard from './BatteryCapacityCard';
import EnergyUsageCard from './EnergyUsageCard';
import { cellBalancePresentation } from './batteryDisplay';
import DiagnosticsPanel from './DiagnosticsPanel';
import { historyPollInterval, startVisiblePolling } from './readPolling';
import logo from './assets/us3000-logo.png';
import './style.css';
import './density.css';
import './theme.css';
import TodayMetrics from './TodayMetrics';
import ThemePicker from './ThemePicker';
import OverviewBrief from './OverviewBrief';
import BatterySessionRecords from './BatterySessionRecords';
import ChartBoundary from './ChartBoundary';
import { PowerFlowHero } from './US3000Visual';
import HardwareProfile from './HardwareProfile';

const Chart = lazy(() => import('./HistoryChart'));

const modes: Record<string, string> = { online: '外部供电', charging: '电池充电中', battery: '电池供电', unknown: '状态待确认' };
const num = (n: number | null | undefined, digits = 1) => typeof n === 'number' && Number.isFinite(n) ? n.toFixed(digits) : '—';
const timeLabel = (n: number) => new Date(n * 1000).toLocaleTimeString('zh-CN', { hour12: false });
const historyRanges = [
  { hours: 1, label: '1 小时' }, { hours: 24, label: '24 小时' }, { hours: 168, label: '7 天' },
  { hours: 720, label: '30 天' }, { hours: 2160, label: '90 天' },
  { hours: 4320, label: '半年', title: '最近 180 天' }, { hours: 8760, label: '1 年', title: '最近 365 天' },
];
const historyDate = (timestamp: number) => new Date(timestamp * 1000).toLocaleString('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});
function historyCoverage(history: History) {
  return typeof history.available_start === 'number' && Number.isFinite(history.available_start)
    && typeof history.available_end === 'number' && Number.isFinite(history.available_end)
    ? `本次查询记录：${historyDate(history.available_start)} 至 ${historyDate(history.available_end)}（本地时间，期间可能有断档）`
    : '尚无已保存的历史记录。';
}
function historySummary(history: History) {
  if (typeof history.available_start !== 'number' || !Number.isFinite(history.available_start)
      || typeof history.available_end !== 'number' || !Number.isFinite(history.available_end)) return '暂无已保存记录 · 统计说明';
  const start = new Date(history.available_start * 1000), end = new Date(history.available_end * 1000);
  const showYear = start.getFullYear() !== end.getFullYear() || end.getFullYear() !== new Date().getFullYear();
  const compact = (date: Date) => date.toLocaleString('zh-CN', {
    ...(showYear ? { year: 'numeric' } as const : {}), month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  });
  return `${history.resolution_sec >= 86400 ? 'UTC 日统计 · ' : ''}已记录 ${compact(start)}–${compact(end)}（本地）· 统计说明`;
}
function historyResolution(seconds: number) {
  if (seconds >= 86400) return '按 UTC 自然日统计；图中日期为 UTC，日界线不等于本地零点。仅统计已采集样本，不代表全天连续记录。';
  const total = Math.round(seconds);
  const hours = Math.floor(total / 3600), minutes = Math.floor(total % 3600 / 60), remainder = total % 60;
  const interval = [hours ? `${hours} 小时` : '', minutes ? `${minutes} ${remainder ? '分' : '分钟'}` : '', remainder ? `${remainder} 秒` : ''].filter(Boolean).join(' ');
  return `每 ${interval}统计，时间按本地显示。`;
}

async function fetchJson<T>(url: string, parentSignal: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  parentSignal.addEventListener('abort', abort, { once: true });
  if (parentSignal.aborted) abort();
  const timeout = setTimeout(abort, 8000);
  try {
    const response = await fetch(url, { signal: controller.signal, cache: 'no-store', mode: 'same-origin', redirect: 'error' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timeout);
    parentSignal.removeEventListener('abort', abort);
  }
}

function powerNote(sample: Sample | null | undefined, kind: 'ac' | 'battery') {
  if (!sample) return '等待实时数据';
  const quality = kind === 'ac' ? sample.ac_estimate_quality : sample.battery_estimate_quality;
  if (quality === 'not_configured') return '尚未启用 · 前往功率校准设置';
  if (quality === 'charge_not_configured') return '回充尚未校准 · 前往校准助手';
  if (quality === 'battery_not_configured') return '电池放电尚未校准';
  if (kind === 'ac' && sample.mode === 'battery') return '电池供电期间不提供此估算';
  if (kind === 'battery' && ['online', 'charging'].includes(sample.mode)) return '外部供电中 · 电池未放电';
  if (quality === 'warming_up') return '供电状态已切换 · 正在稳定读数';
  if (quality === 'unsupported_voltage') return '当前适配器电压不适用已配置的模型';
  if (quality === 'extrapolated') return '超出校准范围 · 仅供参考';
  if (quality === 'custom_unverified') return '自定义系数 · 未独立验证 · 8 秒平滑';
  if (quality === 'invalid_data') return '设备读数暂不可用于估算';
  if (!quality || quality === 'unavailable') return '当前状态暂无可用估算';
  return kind === 'ac' ? '含适配器损耗与回充 · 8 秒平滑' : '电池端 · 标称容量校准 · 8 秒平滑';
}

function App() {
  const [view, setView] = useState<LiveView | null>(null);
  const [receivedAt, setReceivedAt] = useState(Date.now());
  const [historyLoading, setHistoryLoading] = useState(true);
  const [apiError, setApiError] = useState(false);
  const [historyError, setHistoryError] = useState(false);
  const [history, setHistory] = useState<History>({ points: [], resolution_sec: 10 });
  const [hours, setHours] = useState(24);
  const [sessionDays, setSessionDays] = useState(90);
  const [metric, setMetric] = useState('ac_input_estimate_w');
  const [focusCells, setFocusCells] = useState(false);
  const [focusTrend, setFocusTrend] = useState(false);
  const [tab, setTab] = useState(['energy', 'battery', 'hardware', 'diagnostics', 'calibration', 'updates'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview');

  useEffect(() => {
    const onHash = () => {
      const hash = location.hash.slice(1);
      if (hash !== 'main-content') setTab(['energy', 'battery', 'hardware', 'diagnostics', 'calibration', 'updates'].includes(hash) ? hash : 'overview');
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { window.scrollTo(0, 0); }, [tab]);
  useEffect(() => {
    if (tab !== 'battery' || !focusCells) return;
    const heading = document.getElementById('cell-balance-heading');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    setFocusCells(false);
  }, [tab, focusCells]);
  function navigate(next: string) { location.hash = next; setTab(next); }
  function showCells() { setFocusCells(true); navigate('battery'); }
  useEffect(() => {
    if (tab !== 'overview' || !focusTrend) return;
    const heading = document.getElementById('running-trend-heading');
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    setFocusTrend(false);
  }, [tab, focusTrend]);
  function showCellTrend(days: 7 | 30) {
    setMetric('cell_delta_mv'); setHours(days * 24); setFocusTrend(true); navigate('overview');
  }

  const [clock, setClock] = useState(Date.now());
  useEffect(() => {
    let done = false; const controller = new AbortController(); let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try { const body = await fetchJson<LiveView>('/api/live', controller.signal); if (!done) { setView(body); setReceivedAt(Date.now()); setApiError(false); } }
      catch { if (!done) setApiError(true); }
      finally { if (!done) timer = setTimeout(update, 2000); }
    }
    update(); const tick = setInterval(() => setClock(Date.now()), 1000);
    return () => { done = true; controller.abort(); clearTimeout(timer); clearInterval(tick); };
  }, []);
  useEffect(() => {
    if (tab !== 'overview') return;
    let resolution = 0;
    setHistory({ points: [], resolution_sec: 10 });
    setHistoryLoading(true); setHistoryError(false);
    return startVisiblePolling(async signal => {
      await Promise.all([
        fetchJson<History>(`/api/history?hours=${hours}`, signal).then(x => { if (!signal.aborted) { resolution = x.resolution_sec; setHistory(x); setHistoryError(false); } }).catch(() => { if (!signal.aborted) setHistoryError(true); }).finally(() => { if (!signal.aborted) setHistoryLoading(false); }),
      ]);
    }, () => historyPollInterval(hours, resolution));
  }, [hours, tab]);

  const s = view?.sample;
  const age = s && view?.age_sec != null ? Math.max(0, view.age_sec + Math.max(0, clock - receivedAt) / 1000) : null;
  const fresh = !apiError && view?.fresh && age !== null && age <= 10;
  const isBattery = !!fresh && s?.mode === 'battery';
  const currentSample = fresh ? s : null;
  const cellPresentation = cellBalancePresentation(view?.cell_balance, s?.mode, !!fresh);
  const cellWarning = cellPresentation.tone === 'elevated' || cellPresentation.tone === 'check';
  const estimateIssue = calibrationEstimateIssue(view);
  const calibrated = !estimateIssue && (s?.calibration_profile === 'local-19v-v1' || s?.calibration_profile === 'custom');
  const localCalibration = s?.calibration_profile === 'local-19v-v1';
  const coefficients = s?.calibration_coefficients || view?.calibration?.config?.coefficients;
  const nut = view?.nut;
  const unit = metric.endsWith('_w') ? 'W' : metric === 'soc' ? '%' : ['cells', 'adapter_input_voltage_v', 'ups_output_voltage_v'].includes(metric) ? 'V' : 'mV';

  const heroMode = fresh && s && ['online', 'charging', 'battery'].includes(s.mode) ? s.mode : 'stale';
  const powerLabel = isBattery ? '电池放电功率 · 估算' : '交流输入功率 · 估算';
  const powerValue = num(estimateIssue ? null : isBattery ? currentSample?.battery_energy_estimate_w : currentSample?.ac_input_estimate_w);
  const socSegments = currentSample && Number.isFinite(currentSample.soc) ? Math.max(0, Math.min(20, Math.round(currentSample.soc / 5))) : 0;
  const isManagement = ['calibration', 'diagnostics', 'hardware', 'updates'].includes(tab);
  const pageTitle = tab === 'overview' ? '电力概览' : tab === 'energy' ? '用电分析' : tab === 'battery' ? '电池与供电' : tab === 'updates' ? '版本与更新' : tab === 'hardware' ? '硬件档案' : tab === 'calibration' ? '功率校准' : '诊断与说明';

  return (
    <div className="shell">
      <a className="skip-link" href="#main-content" onClick={event => {
        const main = document.getElementById('main-content');
        if (!main) return;
        event.preventDefault();
        main.focus({ preventScroll: true });
        main.scrollIntoView({ block: 'start' });
      }}>跳到主要内容</a>
      <header className="topbar">
        <div className="topbar-inner">
          <a className="brand" href="#overview" aria-label="US3000 电力概览">
            <img className="brand-icon" src={logo} alt="" width="34" height="34" />
            <span className="brand-name">
              US3000
              <span className="brand-sub">只读电力监控</span>
            </span>
          </a>

          <nav className="primary-nav" aria-label="主导航">
            <button aria-current={tab === 'overview' ? 'page' : undefined} className={tab === 'overview' ? 'selected' : ''} onClick={() => navigate('overview')}><Activity size={16} /><span>电力概览</span></button>
            <button aria-current={tab === 'energy' ? 'page' : undefined} className={tab === 'energy' ? 'selected' : ''} onClick={() => navigate('energy')}><Zap size={16} /><span>用电分析</span></button>
            <button aria-current={tab === 'battery' ? 'page' : undefined} className={tab === 'battery' ? 'selected' : ''} onClick={() => navigate('battery')}><BatteryCharging size={16} /><span>电池与供电</span></button>
            <button aria-current={isManagement ? 'page' : undefined} className={isManagement ? 'selected' : ''} onClick={() => navigate('diagnostics')}><SlidersHorizontal size={16} /><span>设备管理</span></button>
          </nav>

          <div className="topbar-right">
            <div className="header-status">
              {isBattery && <span className="header-battery"><AlertTriangle size={14} />电池供电</span>}
              <span className={`live-badge ${fresh ? 'is-live' : 'is-stale'}`}>
                <span className={`dot ${fresh ? 'green' : 'amber'}`} />
                {fresh ? '实时采集' : apiError ? '连接中断' : view ? '等待数据' : '连接中'}
              </span>
              <span className="header-clock">{new Date(clock).toLocaleTimeString('zh-CN', { hour12: false })}</span>
            </div>
            <ThemePicker />
          </div>
        </div>
      </header>

      <main id="main-content" tabIndex={-1}>
        <div className="page-heading">
          <div className="page-title-block">
            <h1>{pageTitle}</h1>
            <span className="page-subtitle">UGREEN US3000 120 W DC UPS · 采集与面板独立运行</span>
          </div>
          {isManagement ? (
            <nav className="management-nav range" aria-label="设备管理">
              {[['diagnostics', '运行诊断'], ['calibration', '功率校准'], ['updates', '版本与更新'], ['hardware', '硬件档案']].map(([key, label]) => (
                <button key={key} className={tab === key ? 'active' : ''} aria-current={tab === key ? 'page' : undefined} onClick={() => navigate(key)}>{label}</button>
              ))}
            </nav>
          ) : (
            <div className="serial">USB 直连 · <span>{view?.device?.serial || 'US3000'}</span></div>
          )}
        </div>

        {isBattery && <div className="power-alert" role="alert"><AlertTriangle size={21} /><div><strong>UPS 电池供电</strong><span>请检查外部电源</span></div>{Number.isFinite(currentSample?.soc) && <span className="power-alert-soc">当前电量 <strong>{num(currentSample?.soc, 0)}%</strong></span>}</div>}
        {cellWarning && <div className={`cell-alert ${cellPresentation.tone}`} role="status"><AlertTriangle size={20} /><div><strong>{cellPresentation.tone === 'check' ? '电芯压差建议检查' : '电芯压差偏大'} · {num(currentSample?.cell_delta_mv, 0)} mV</strong><span>待机观察参考</span></div><button type="button" onClick={showCells}>查看电芯<ChevronRight size={15} /></button></div>}
        {view?.source === 'replay' && <div className="notice">演示数据 · 用于功能预览，不代表 NAS 当前状态。</div>}
        {!fresh && <div className="notice" role="status">{apiError ? '面板连接中断。' : '正在等待有效的 UPS 数据。'}{s ? ` 最近一次数据：${timeLabel(s.timestamp)}。实时数值已隐藏。` : ' 连接后将自动显示。'}</div>}
        {fresh && estimateIssue && <div className="notice" role="status">功率估算与对应能量累计已暂停：{estimateIssue} 电量、电压等有效读数继续显示。<a href="#calibration">查看校准设置 ↗</a></div>}
        {view?.storage_error && <div className="notice">{view.storage_error} 实时数据仍可查看。</div>}

        {tab === 'overview' ? <>
          <div className="overview-bento">
            <section className={`panel hero-instrument ${isBattery ? 'summary-on-battery' : ''}`} data-mode={heroMode} aria-label="实时供电与读数">
              <div className="supply-status-row">
                <div className="supply-state">
                  <span className={`mode-pill mode-${heroMode}`}>
                    <span className={`dot ${fresh ? (isBattery ? 'amber' : 'green') : 'amber'}`} />
                    {fresh && s ? modes[s.mode] || modes.unknown : '等待有效数据'}
                  </span>
                  <span className="supply-age">{fresh ? `${Math.floor(age!)} 秒前更新` : '实时数值已隐藏'}</span>
                </div>
                <a className="power-calibration-link" href="#calibration">
                  <SlidersHorizontal size={13} />
                  <span>{fresh ? '当前校准' : s ? '最近校准' : '校准设置'}{s || view?.calibration_validation?.profile ? ` · ${calibrationLabel(s?.calibration_profile ?? view?.calibration_validation?.profile)}` : ''}</span>
                  <ChevronRight size={13} />
                </a>
              </div>

              <PowerFlowHero sample={s} fresh={!!fresh} />

              <div className="instrument-strip">
                <article className="instrument-cell instrument-power">
                  <div className="metric-label"><Zap size={15} />{powerLabel}</div>
                  <div className="metric-value">{powerValue}<span>W</span></div>
                  <div className="muted">{estimateIssue ? '校准信息异常 · 功率估算暂停' : powerNote(currentSample, isBattery ? 'battery' : 'ac')}</div>
                </article>

                <article className="instrument-cell instrument-soc">
                  <div className="metric-label"><BatteryCharging size={15} />电池电量</div>
                  <div className="metric-value">{num(currentSample?.soc, 0)}<span>%</span></div>
                  <div className="soc-segments" aria-hidden="true">
                    {Array.from({ length: 20 }, (_, i) => (
                      <i key={i} className={i < socSegments ? 'filled' : ''} />
                    ))}
                  </div>
                  <div className="muted">设备报告值 · 标称 43.2 Wh</div>
                </article>

                <button type="button" className="instrument-cell instrument-cells-btn" onClick={showCells}>
                  <div className="metric-label">
                    <span>4S 电芯压差</span>
                    <span className={`mini-tone tone-${cellPresentation.tone}`}>{cellPresentation.label}</span>
                  </div>
                  <div className="metric-value">{num(currentSample?.cell_delta_mv, 0)}<span>mV</span></div>
                  <div className="mini-cell-grid">
                    {[0, 1, 2, 3].map(idx => (
                      <span key={idx}>
                        <small>0{idx + 1}</small>
                        <strong>{num(currentSample?.cells?.[idx], 3)}</strong>
                      </span>
                    ))}
                  </div>
                </button>
              </div>

              <div className="power-caption">
                <span>功率估算非 NAS 输出功率。<a href="#diagnostics">估算依据 ↗</a></span>
                <details className="telemetry-details">
                  <summary>详细电压与充放电读数</summary>
                  <dl className="telemetry-readings">
                    <div><dt>电池组电压 · 额定 43.2 Wh</dt><dd>{num(currentSample?.battery_voltage, 3)} <small>V</small></dd></div>
                    <div><dt>适配器输入 · 直流侧</dt><dd>{num(currentSample?.input_voltage, 3)} <small>V</small></dd></div>
                    <div><dt>UPS 输出电压</dt><dd>{num(currentSample?.output_voltage, 3)} <small>V</small></dd></div>
                    <div><dt>电池充电电流 · 估算</dt><dd>{num(currentSample?.battery_charge_current_candidate_a, 3)} <small>A</small></dd></div>
                    <div><dt>电池充电功率 · 估算</dt><dd>{num(currentSample?.battery_charge_power_candidate_w)} <small>W</small></dd></div>
                    <div><dt>电池放电电流 · 估算</dt><dd>{num(currentSample?.battery_discharge_current_candidate_a, 3)} <small>A</small></dd></div>
                  </dl>
                  <p className="telemetry-note">电流为设备换算值，尚无独立精度验证；放电功率校准不改变这里的电流。<a href="#diagnostics">数据说明 ↗</a></p>
                </details>
              </div>
            </section>

            <div className="overview-side">
              <TodayMetrics />
            </div>
          </div>

          <OverviewBrief view={view} fresh={!!fresh} estimateIssue={estimateIssue} />

          <section className="overview-trend">
            <article className="panel trend">
              <div className="panel-heading trend-header">
                <div>
                  <h3 id="running-trend-heading" tabIndex={-1}>运行趋势 <span>{unit}</span></h3>
                  <p>{metric === 'ac_input_estimate_w' ? '交流输入估算 · 电池供电期间留空' : metric === 'battery_energy_estimate_w' ? '电池端估算 · 外部供电期间留空' : metric === 'cell_delta_mv' ? '同时查看压差均值与峰值 · 中断时段留空' : '历史趋势 · 中断时段留空'}</p>
                </div>
                <div className="range history-range" role="group" aria-label="趋势时间范围">
                  {historyRanges.map(range => (
                    <button key={range.hours} type="button" title={range.title} aria-pressed={hours === range.hours} className={hours === range.hours ? 'active' : ''} onClick={() => setHours(range.hours)}>{range.label}</button>
                  ))}
                </div>
              </div>
              <div className="chart-controls">
                <select aria-label="趋势指标" value={metric} onChange={e => setMetric(e.target.value)}>
                  <option value="ac_input_estimate_w">交流输入功率 · 估算</option>
                  <option value="adapter_input_voltage_v">适配器输入电压</option>
                  <option value="ups_output_voltage_v">UPS 输出电压</option>
                  <option value="battery_charge_power_candidate_w">电池充电功率 · 估算</option>
                  <option value="battery_energy_estimate_w">电池放电功率 · 估算</option>
                  <option value="soc">电量</option>
                  <option value="cells">四节电芯电压</option>
                  <option value="cell_delta_mv">电芯压差 · 均值与峰值</option>
                </select>
                <a className="export-btn" href={`/api/export.csv?hours=${hours}`}><ArrowDownToLine size={14} />导出 CSV</a>
              </div>
              {historyLoading ? (
                <div className="chart-empty" role="status">正在加载历史记录…</div>
              ) : historyError ? (
                <div className="chart-empty">历史查询暂不可用，将自动重试。</div>
              ) : history.points.some(p => metric === 'cells' ? ['cell_1', 'cell_2', 'cell_3', 'cell_4'].some(key => Number.isFinite(p.values[key])) : Number.isFinite(p.values[metric]) || (metric === 'cell_delta_mv' && Number.isFinite(p.max.cell_delta_mv))) ? (
                <ChartBoundary><Suspense fallback={<div className="chart-empty" role="status">正在加载趋势图…</div>}><Chart history={history} metric={metric} unit={unit} /></Suspense></ChartBoundary>
              ) : (
                <div className="chart-empty"><Activity size={28} /><span>所选时间内暂无该指标记录</span><small>有可用读数时将自动记录，未记录的时段不会补齐。</small></div>
              )}
              {!historyLoading && !historyError && (
                <details className="history-coverage">
                  <summary>{historySummary(history)}</summary>
                  <p>{historyCoverage(history)}</p>
                  <p>{historyResolution(history.resolution_sec)}{metric === 'cell_delta_mv' ? '峰值是统计周期内实际记录的最大压差。' : ''}</p>
                </details>
              )}
            </article>
          </section>

          <EventTimeline compact />
        </> : tab === 'energy' ? (
          <EnergyUsageCard />
        ) : tab === 'battery' ? <>
          <CellBalanceCard sample={s} report={view?.cell_balance} fresh={!!fresh} trendHours={hours} trendMetric={metric} onTrend={showCellTrend} />
          <BatteryCapacityCard />
          <BatterySessionRecords key={sessionDays} days={sessionDays} onDaysChange={setSessionDays} />
          <EventTimeline />
        </> : tab === 'updates' ? (
          <DiagnosticsPanel updates live={view} liveFresh={!!fresh} />
        ) : tab === 'calibration' ? (
          <CalibrationSettings live={view} liveFresh={!!fresh} liveAge={age} />
        ) : tab === 'hardware' ? (
          <HardwareProfile />
        ) : (
          <section className="diag-page">
            <DiagnosticsPanel live={view} liveFresh={!!fresh} />
            <details className="diag-legacy">
              <summary>功率估算与原始字段说明</summary>
              <section className="diagnostic-grid">
                <article className="panel">
                  <h3>数据来源与精度</h3>
                  <p>实时数据来自本机 UPS USB 遥测。电量、电压为设备报告值；功率和电池电流属于估算值。</p>
                  <h3>交流输入功率</h3>
                  <p>{calibrated ? localCalibration ? '已启用开发样机 19 V 适配器校准，包含回充补偿，采用 8 秒平滑。' : '已启用自定义系数，采用 8 秒平滑；自定义估算未经过独立验证。' : '当前尚未启用适用于此设备的功率校准。电量、电压和设备电流仍正常显示；功率主卡在配置校准后提供估算。'}面板运行不读取智能插座。</p>
                  <p>开源安装默认不套用其他设备的校准系数。可在<a href="#calibration">功率校准</a>中查看实际生效的系数，或依据本机测量调整自定义系数。</p>
                  {localCalibration && <p>开发样机配置的非充电独立样本平均绝对误差约 1.4 W；充电时段后半段验证约 1.1 W，最大约 4.6 W。验证范围约 58–83 W，不代表全量程精度。更换适配器、固件或接线后需要重新校准。</p>}
                  <p>开发样机配置超出已验证负载或充电电流范围时标注“仅供参考”；电池供电时不提供交流估算。电池侧功率与电流未经过独立直流仪表校准，不能视作 NAS 输出功率。</p>
                  <h3>电池供电功率</h3>
                  <p>电池放电功率表示电池端释放能量的速率，包含 UPS 转换损耗，与 NAS 输出功率不同。开发样机配置使用 43.2 Wh 标称能量及长放电电量趋势校准，并作 8 秒平滑；假设实际容量接近标称、SOC 近似能量比例。容量衰减可能使估算偏高，尚无独立仪表精度验证。</p>
                  <h3>放电能量记录</h3>
                  <p>逐次记录的 Wh 仅估算首末电池供电采样之间的电池端能量。使用相邻有效样本的未平滑放电原始功率乘以记录时的电池放电倍率积分；与主卡的 8 秒平滑功率显示不同。采样缺口不补算，覆盖率与供电会话是否完整分别标注。观测范围、校准依据不同的记录不汇总成范围总 Wh，也不反推满容量或健康百分比。</p>
                  <h3>电芯压差参考</h3>
                  <p>分级只在连续外部供电且电池未充电满 30 分钟后使用，当前参考区间还需持续 2 分钟才确认。充放电期间只展示工况和原始读数；中断后重新观察。阈值为参考值，未获厂家验证，压差不等于电池容量或健康度。</p>
                  <h3>历史与状态</h3>
                  <p>状态切换和数据中断分别记录。不同计算版本的历史分开存储；无数据时留空。设备未提供可用的续航与负载率，因此不展示。</p>
                </article>
                <article className="panel">
                  <h3>连接与记录</h3>
                  <dl>
                    {[
                      ['校准配置', calibrationLabel(s?.calibration_profile ?? view?.calibration_validation?.profile)],
                      ['采集连接', fresh ? '正常' : '等待恢复'],
                      ['历史存储', view ? view.storage_error || '正常' : '等待数据'],
                      ['有效报文', view?.diagnostics?.frames ?? '—'],
                      ['丢弃报文', view?.diagnostics?.dropped ?? '—'],
                      ['系统 UPS 服务', nut?.fresh ? '已连接' : '暂不可用'],
                    ].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
                  </dl>
                  <p className="muted">监控采用只读采集。关机与电源保护由 NAS 系统管理。</p>
                  <details>
                    <summary>高级诊断</summary>
                    <p>输出电流原读数：{num(currentSample?.current, 3)} A；输出功率原计算：{num(currentSample?.dc_power_estimate_w)} W。两者未完成测点及比例校准，不作为主要功耗指标。</p>
                    <p>充电电流使用字节 29–30，放电电流使用 31–32，按原值 ÷ 1000 计算；电池功率使用电池组电压。字节 20 不解释为总输入电流。</p>
                    <p>{calibrated && coefficients ? `最近报告的系数：交流基底 ${String(coefficients.base_gain)}，回充补偿 ${coefficients.charge_gain === null ? '未校准' : String(coefficients.charge_gain)}，电池放电 ${coefficients.battery_gain === null ? '未校准' : String(coefficients.battery_gain)}。` : '当前未报告已启用的校准系数。'}<a href="#calibration">查看系数与公式 ↗</a> 系数为经验参数，不是转换效率。</p>
                    <dl>{Object.entries(currentSample?.raw_fields?.be_u16 || {}).map(([k, v]) => <div key={k}><dt>字节 {k}–{Number(k) + 1}</dt><dd>{v}</dd></div>)}</dl>
                    <h3>系统接口原值</h3>
                    <dl>{Object.entries(nut?.values || {}).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
                  </details>
                  {s?.warnings?.map(w => <p className="notice" key={w}>{w}</p>)}
                </article>
              </section>
            </details>
          </section>
        )}

        <footer>
          <span><ShieldCheck size={14} />面板不执行关机或 UPS 控制 · 采集与保护独立运行</span>
          <span>US3000 Monitor · v{__APP_VERSION__}</span>
        </footer>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
