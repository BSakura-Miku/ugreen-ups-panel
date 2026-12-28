import { useEffect, useState } from 'react';
import { Activity, BatteryCharging, CalendarDays, ChevronRight } from 'lucide-react';
import type { BatterySessions } from './types';
import { readJson, startVisiblePolling } from './readPolling';
import { readEnergyUsageMonth, energyKwh, energyCoverage } from './energyUsageDisplay';
import { capacityIndexLabel, capacityPresentation, parseBatteryCapacityReport } from './batteryCapacityDisplay';
import type { BatteryCapacityReport } from './batteryCapacityDisplay';
import type { EnergyUsageMonth } from './energyUsageDisplay';

export default function OverviewBrief({ fresh }: { fresh: boolean }) {
  const [month, setMonth] = useState<EnergyUsageMonth | null>(null);
  const [sessions, setSessions] = useState<BatterySessions | null>(null);
  const [capacity, setCapacity] = useState<BatteryCapacityReport | null>(null);
  const [errors, setErrors] = useState({ month: false, sessions: false, capacity: false });

  useEffect(() => startVisiblePolling(async signal => {
    const [m, s, c] = await Promise.allSettled([
      readEnergyUsageMonth(null, signal),
      readJson<BatterySessions>('/api/battery-sessions?days=90&limit=1', signal),
      readJson('/api/battery-capacity', signal).then(value => {
        const report = parseBatteryCapacityReport(value);
        if (!report) throw new Error('容量摘要响应无效');
        return report;
      }),
    ]);
    if (signal.aborted) return;
    if (m.status === 'fulfilled') setMonth(m.value);
    if (s.status === 'fulfilled') setSessions(s.value);
    if (c.status === 'fulfilled') setCapacity(c.value);
    setErrors({ month: m.status === 'rejected', sessions: s.status === 'rejected', capacity: c.status === 'rejected' });
  }, () => 30000), []);

  const capacityView = capacityPresentation(capacity, errors.capacity);
  const latest = sessions?.records[0];
  const showIndex = capacityView.tone === 'ready' && capacityView.index !== null;
  const historical = capacityView.historical || (!fresh && showIndex);
  return (
    <section className="brief-grid">
      <article className="panel brief-card">
        <div className="brief-head">
          <h3>本月用电 · 估算</h3>
          <CalendarDays size={16} />
        </div>
        <div className="brief-main">
          <strong className="brief-number">{errors.month ? '—' : energyKwh(month?.summary.estimate_kwh)} <small>kWh</small></strong>
        </div>
        <p className="muted">
          {errors.month ? '摘要暂不可用，正在重试' : `覆盖率 ${energyCoverage(month?.summary.coverage_ratio)}`}
        </p>
        <a className="brief-link" href="#energy">日历与费用 <ChevronRight size={14} /></a>
      </article>

      <article className="panel brief-card">
        <div className="brief-head">
          <h3>相对容量</h3>
          <BatteryCharging size={16} />
        </div>
        <div className="brief-main">
          {showIndex ? (
            <strong className="brief-number">{capacityIndexLabel(capacityView.index)}<small>%</small></strong>
          ) : (
            <strong className="brief-session-val">{capacityView.label}</strong>
          )}
        </div>
        <p className="muted">
          {historical ? '上次观测 · ' : ''}
          {showIndex ? '相对校准基线 · ' : ''}
          {capacityView.tone !== 'muted' ? `匹配 ${capacityView.sampleCount}/3` : errors.capacity ? '正在重试' : capacity?.status === 'not_configured' ? '未校准放电功率' : null}
        </p>
        <a className="brief-link" href="#battery">电芯与容量 <ChevronRight size={14} /></a>
      </article>

      <article className="panel brief-card">
        <div className="brief-head">
          <h3>最近电池供电</h3>
          <Activity size={16} />
        </div>
        <div className="brief-main">
          {errors.sessions ? (
            <p className="muted">摘要暂不可用</p>
          ) : latest ? (
            <strong className="brief-session-val">
              {latest.observed_duration_sec === 0
                ? '单点观测'
                : `${latest.observed_duration_sec < 60 ? '不到 1 分钟' : `${Math.floor(latest.observed_duration_sec / 60)} 分钟`} · ${latest.status === 'complete' ? '完整记录' : latest.status === 'ongoing' ? '记录中' : '不完整记录'}`}
            </strong>
          ) : (
            <strong className="brief-session-val">暂无记录</strong>
          )}
        </div>
        <p className="muted">
          {errors.sessions
            ? '正在重试查询'
            : latest
              ? new Date(latest.start_ts * 1000).toLocaleString('zh-CN', { hour12: false })
              : '近 90 天'}
        </p>
        <a className="brief-link" href="#battery">供电详情 <ChevronRight size={14} /></a>
      </article>
    </section>
  );
}
