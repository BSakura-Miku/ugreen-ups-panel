import { useEffect, useState } from 'react';
import { energyCoverage, energyKwh, energyMonthLabel, readEnergyMonthlyHistory } from './energyUsageDisplay';
import type { EnergyMonthlyHistory } from './energyUsageDisplay';
import { startVisiblePolling } from './readPolling';
import './usage-analysis.css';

export default function AnnualUsage({ onSelectMonth }: { onSelectMonth: (month: string) => void }) {
  const [data, setData] = useState<EnergyMonthlyHistory | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => startVisiblePolling(async signal => {
    try {
      const next = await readEnergyMonthlyHistory(signal);
      if (!signal.aborted) { setData(next); setError(false); }
    } catch {
      if (!signal.aborted) setError(true);
    }
  }, () => 60000), []);

  const hasData = data?.months.some(month => month.estimate_kwh !== null);
  const max = Math.max(0, ...(data?.months.map(month => month.estimate_kwh ?? 0) ?? []));
  const step = max >= .001 ? 10 ** Math.floor(Math.log10(max)) : max || 1;
  const scale = max > 0 ? Math.ceil(max / step) * step : 1;
  const left = 48, top = 22, width = 650, height = 125, bottom = height + top;
  const slot = width / (data?.months.length || 12);

  return <section className="annual-usage" aria-labelledby="annual-usage-heading" aria-busy={!data && !error}>
    <h4 id="annual-usage-heading">近 12 个月用电</h4>
    <p className="muted">按北京时间累计每月已记录的市电输入。本月统计截至当前，缺采时段不补算。</p>
    {error && <p role="status">{data ? '更新失败，以下为上次查询结果。' : '月度历史暂不可用，正在重试。'}</p>}
    {!data && !error && <p className="muted" role="status">正在读取月度历史…</p>}
    {data && !hasData && <p className="energy-chart-empty">近 12 个月暂无已记录用电。</p>}
    {data && hasData && <>
      <figure className="annual-usage-chart">
        <div className="annual-chart-scroll" tabIndex={0} role="region" aria-label="月度用电图，可横向滚动">
          <svg viewBox="0 0 716 190" role="img" aria-label="近 12 个月用电柱状图。斜纹表示覆盖率低于 99.5%，无柱表示暂无记录。具体月度数据见下表。">
            <defs><pattern id="annual-limited-coverage" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <path d="M0 0V5" className="annual-bar-hatch" />
            </pattern></defs>
            <text x={left - 7} y={11} textAnchor="end">kWh</text>
            {[0, .5, 1].map(ratio => {
              const y = bottom - ratio * height;
              return <g key={ratio}><line x1={left} x2={left + width} y1={y} y2={y} className="annual-chart-grid" />
                <text x={left - 7} y={y + 4} textAnchor="end">{Number((ratio * scale).toPrecision(3))}</text></g>;
            })}
            {data.months.map((month, index) => {
              const x = left + (index + .5) * slot;
              const barHeight = (month.estimate_kwh ?? 0) / scale * height;
              const barWidth = Math.min(slot * .65, 32);
              const limited = (month.coverage_ratio ?? 0) < .995;
              const label = Number(month.month.slice(5));
              return <g key={month.month}>
                <title>{energyMonthLabel(month.month)} · {month.estimate_kwh === null ? '暂无记录' : `${energyKwh(month.estimate_kwh)} kWh · 覆盖 ${energyCoverage(month.coverage_ratio)}`}</title>
                {month.estimate_kwh !== null && (barHeight > 0
                  ? <><rect className={limited ? 'annual-bar annual-bar-limited' : 'annual-bar'} x={x - barWidth / 2} y={bottom - barHeight} width={barWidth} height={barHeight} rx="2"/>
                    {limited && <rect fill="url(#annual-limited-coverage)" x={x - barWidth / 2} y={bottom - barHeight} width={barWidth} height={barHeight} rx="2"/>}</>
                  : <line className={limited ? 'annual-bar-zero annual-bar-zero-limited' : 'annual-bar-zero'} x1={x - barWidth / 2} x2={x + barWidth / 2} y1={bottom} y2={bottom}/>)}
                <text x={x} y={bottom + 17} textAnchor="middle">{label}月</text>
                {(index === 0 || label === 1) && <text x={x} y={bottom + 33} textAnchor="middle">{month.month.slice(0, 4)}</text>}
              </g>;
            })}
          </svg>
        </div>
        <figcaption><span><i className="annual-key annual-key-covered" aria-hidden="true"/>覆盖至少 99.5%</span><span><i className="annual-key annual-key-limited" aria-hidden="true"/>覆盖低于 99.5%</span><span>短线表示已记录 0 kWh，空白表示暂无记录</span></figcaption>
      </figure>
      <div className="usage-table annual-usage-table"><table>
        <caption className="visually-hidden">各月用电量、记录覆盖率和费用</caption>
        <thead><tr><th scope="col">月份</th><th scope="col">已记录 kWh</th><th scope="col">覆盖率</th><th scope="col">费用估算</th></tr></thead>
        <tbody>{[...data.months].reverse().map(month => {
          const label = energyMonthLabel(month.month);
          const costs = Object.entries(month.cost_totals);
          return <tr key={month.month}>
            <th scope="row">{month.estimate_kwh === null ? label : <button type="button" className="annual-month-link" aria-label={`查看 ${label}用电日历`} onClick={() => onSelectMonth(month.month)}>{label}</button>}
              {month.month === data.current_month && <small>截至当前</small>}</th>
            <td>{month.estimate_kwh === null ? '暂无记录' : energyKwh(month.estimate_kwh)}</td>
            <td>{energyCoverage(month.coverage_ratio)}</td>
            <td>{costs.length ? costs.map(([currency, amount]) => <span key={currency}>{energyKwh(amount, 2)} {currency === 'CNY' ? '元' : currency}</span>)
              : month.unpriced_kwh === 0 ? '—' : null}{month.unpriced_kwh > 0 && <small>未计价 {energyKwh(month.unpriced_kwh)} kWh</small>}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <p className="muted">费用按各天生效的电价估算，多种币种分别显示。</p>
    </>}
  </section>;
}
