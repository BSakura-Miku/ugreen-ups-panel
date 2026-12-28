import type { BatterySessionEnergy as Energy } from './types';
import { energyBasisLabel, energyCoverageLabel, energyEstimateValue, energyReasonLabels, energyStatusLabel, energyWhLabel, shortDurationLabel } from './batteryDisplay';
import { formatCoefficient } from './calibrationDraft';

const soc = (value: number | null) => typeof value === 'number' && Number.isFinite(value) ? `${value.toFixed(1).replace(/\.0$/, '')}%` : '—';

export default function BatterySessionEnergy({ energy }: { energy: Energy | null | undefined }) {
  const current = energy?.schema === 1 ? energy : null;
  const reasons = energyReasonLabels(current?.reasons);
  const gain = current?.basis?.battery_gain;
  const hasGain = typeof gain === 'number' && Number.isFinite(gain) && gain > 0;
  return <div className="session-energy">
    <div className="session-energy-value"><strong>{energyWhLabel(energyEstimateValue(current))}</strong><small className="session-inline-unit">Wh · 估算</small></div>
    <small className={`session-energy-status ${current?.status === 'partial' ? 'partial' : ''}`}>{energyStatusLabel(energy)}</small>
    {current && <>
      <small>覆盖 {energyCoverageLabel(current.coverage_ratio)} · {shortDurationLabel(current.covered_duration_sec)}</small>
      <details className="session-energy-details"><summary>依据与缺口</summary>
        <p>功率依据 · {energyBasisLabel(current.basis)}</p>
        {hasGain && <p>放电系数 g = <span title={String(gain)}>{formatCoefficient(gain)}</span></p>}
        <p>观测时长 {shortDurationLabel(current.observed_duration_sec)}</p>
        <p>电量 {soc(current.start_soc)} → {soc(current.end_soc)}。</p>
        {reasons.length ? <ul>{reasons.map(reason => <li key={reason}>{reason}</li>)}</ul> : <p>{current.status === 'available' ? '观测期间无缺口。' : '尚无足够的连续数据可供估算。'}</p>}
        <p>按相邻有效样本的原始放电功率 × g 积分，未做 8 秒平滑。仅计电池端能量。</p>
      </details>
    </>}
  </div>;
}
