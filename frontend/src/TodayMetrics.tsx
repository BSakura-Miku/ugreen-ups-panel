import { useEffect, useState } from 'react';
import { Coins, Zap } from 'lucide-react';
import { energyKwh, energyCoverage, energyDuration, readEnergyUsageDay } from './energyUsageDisplay';
import type { EnergyUsageDay } from './energyUsageDisplay';
import { startVisiblePolling } from './readPolling';

export default function TodayMetrics() {
  const [day, setDay] = useState<EnergyUsageDay | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => startVisiblePolling(async signal => {
    try {
      const next = await readEnergyUsageDay(null, signal);
      if (!signal.aborted) { setDay(next); setError(false); }
    } catch { if (!signal.aborted) setError(true); }
  }, () => 30000), []);

  const current = !error ? day : null;
  const ratio = current?.day.coverage_ratio;
  const ratioPct = typeof ratio === 'number' && Number.isFinite(ratio) ? Math.max(0, Math.min(100, ratio * 100)) : 0;

  return (
    <section className="panel today-panel" aria-label="今日用电与费用估算">
      <div className="today-panel-head">
        <h3>今日统计</h3>
        <span className="today-zone-tag">北京时间</span>
      </div>
      <div className="today-metric-block today-energy">
        <div className="metric-label"><Zap size={15} />今日用电 · 估算</div>
        <div className="metric-value">{energyKwh(current?.day.estimate_kwh)}<span>kWh</span></div>
        <p className="muted">
          {error
            ? '查询暂不可用，正在重试'
            : current
              ? `均功率 ${typeof current.day.average_power_w === 'number' && Number.isFinite(current.day.average_power_w) ? `${current.day.average_power_w.toFixed(1)} W` : '—'}${current.capture_fresh ? '' : ' · 采集离线'}`
              : '正在读取今日记录'}
        </p>
      </div>
      <div className="today-metric-block today-cost">
        <div className="metric-label"><Coins size={15} />今日电费 · 估算</div>
        <div className="metric-value">
          {energyKwh(current?.cost?.estimate_cost, 2)}
          <span>{current?.cost?.currency === 'CNY' ? '元' : current?.cost?.currency ?? ''}</span>
        </div>
        <p className="muted">
          {error
            ? '查询暂不可用'
            : !current ? '正在读取今日费用'
            : current.cost?.rate == null
              ? '未设置电价 · 可在用电分析中配置'
              : `${current.cost.rate} ${current.cost.currency === 'CNY' ? '元' : current.cost.currency} / kWh · 不补算缺采`}
        </p>
      </div>
      <div className="today-coverage">
        <div className="today-coverage-row">
          <span>今日记录覆盖</span>
          <strong>{error ? '—' : energyCoverage(ratio)}</strong>
        </div>
        <div className="today-coverage-track" aria-hidden="true">
          <i style={{ width: `${ratioPct}%` }} />
        </div>
        <div className="today-coverage-meta">
          <span>{current ? `已记录 ${energyDuration(current.day.covered_sec)} / ${energyDuration(current.day.expected_sec)}` : '等待覆盖统计'}</span>
          <a href="#energy">日历明细 →</a>
        </div>
      </div>
    </section>
  );
}
