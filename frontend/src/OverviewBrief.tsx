import { useEffect, useState } from 'react';
import { Activity, BatteryCharging, CalendarDays, ChevronRight } from 'lucide-react';
import type { BatterySessions, LiveView } from './types';
import { readJson, startVisiblePolling } from './readPolling';
import { readEnergyUsageMonth, energyKwh, energyCoverage } from './energyUsageDisplay';
import { cellBalancePresentation } from './batteryDisplay';
import { capacityPresentation, parseBatteryCapacityReport } from './batteryCapacityDisplay';
import type { BatteryCapacityReport } from './batteryCapacityDisplay';
import type { EnergyUsageMonth } from './energyUsageDisplay';

export default function OverviewBrief({ view, fresh, estimateIssue }: { view: LiveView | null; fresh: boolean; estimateIssue: string | null }) {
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

  const cell = cellBalancePresentation(view?.cell_balance, view?.sample?.mode, fresh);
  const capacityView = capacityPresentation(capacity, errors.capacity);
  const latest = sessions?.records[0];
  const issues = [
    !fresh ? { text: '采集暂不可用，实时读数隐藏，历史累计可能出现缺口。', link: '#diagnostics', action: '检查采集连接' } : null,
    view?.storage_error ? { text: '历史写入异常，实时读数仍可查看。', link: '#diagnostics', action: '检查存储状态' } : null,
    estimateIssue ? { text: `功率与能量估算暂停：${estimateIssue}`, link: '#calibration', action: '检查校准配置' } : null,
  ].filter(Boolean);

  return (
    <>
      {!!issues.length && (
        <section className="panel anomaly-summary">
          <h3>需要关注</h3>
          {issues.map((issue, i) => issue && (
            <p key={i}>{issue.text} <a href={issue.link}>{issue.action} →</a></p>
          ))}
        </section>
      )}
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
            {errors.month ? '摘要暂不可用，正在重试' : `已记录部分 · 覆盖 ${energyCoverage(month?.summary.coverage_ratio)}`}
          </p>
          <a className="brief-link" href="#energy">查看日历与费用 <ChevronRight size={14} /></a>
        </article>

        <article className="panel brief-card">
          <div className="brief-head">
            <h3>电池观察</h3>
            <BatteryCharging size={16} />
          </div>
          <div className="brief-main">
            <strong className="brief-number">
              {fresh && Number.isFinite(view?.sample?.cell_delta_mv) ? view?.sample?.cell_delta_mv?.toFixed(0) : '—'}
              <small>mV</small>
            </strong>
            <span className={`brief-pill tone-${cell.tone}`}>{cell.label}</span>
          </div>
          <p className="muted">
            容量参考 · {capacityView.label}
            {capacity && !errors.capacity && !['not_configured', 'incompatible'].includes(capacity.status) ? ` · 匹配 ${capacityView.sampleCount}/3` : ''}
          </p>
          <a className="brief-link" href="#battery">查看电芯与参考进度 <ChevronRight size={14} /></a>
        </article>

        <article className="panel brief-card">
          <div className="brief-head">
            <h3>最近电池供电观测</h3>
            <Activity size={16} />
          </div>
          <div className="brief-main">
            {errors.sessions ? (
              <p className="muted">摘要暂不可用</p>
            ) : latest ? (
              <strong className="brief-session-val">
                {latest.observed_duration_sec === 0
                  ? '单点观测'
                  : `${latest.observed_duration_sec < 60 ? '不到 1 分钟' : `${Math.floor(latest.observed_duration_sec / 60)} 分钟`} · ${latest.status === 'complete' ? '完整记录' : latest.status === 'ongoing' ? '最近记录中' : '不完整记录'}`}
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
                : '近 90 天暂无记录'}
          </p>
          <a className="brief-link" href="#battery">查看供电详情 <ChevronRight size={14} /></a>
        </article>
      </section>
    </>
  );
}
