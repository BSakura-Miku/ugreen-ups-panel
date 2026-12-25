import type { Sample } from './types';
import { ChevronRight } from 'lucide-react';

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const fmtV = (value: unknown, digits = 2) => finite(value) ? `${value.toFixed(digits)} V` : '—';

export function PowerFlowHero({ sample, fresh }: {
  sample: Sample | null | undefined;
  fresh: boolean;
}) {
  const mode = fresh && sample ? sample.mode : 'stale';
  const isBattery = mode === 'battery';
  const isExternal = mode === 'online' || mode === 'charging';
  const pathKnown = isExternal || isBattery;
  const current = fresh ? sample : null;
  const inputV = isBattery ? '市电断开' : isExternal ? fmtV(current?.adapter_input_voltage_v ?? current?.input_voltage) : '—';
  const outputV = fmtV(current?.output_voltage);
  const packV = current ? fmtV(current.battery_voltage) : '—';
  const soc = current && finite(current.soc) ? Math.max(0, Math.min(100, current.soc)) : null;
  const socText = soc === null ? '—' : `${soc.toFixed(0)}%`;
  const packStatus = mode === 'charging' ? '电池补电中' : isBattery ? '电池放电中' : mode === 'online' ? '外部供电' : mode === 'stale' ? '等待遥测' : '供电状态未知';
  const ariaLabel = isBattery
    ? `当前由 US3000 电池向 NAS 供电，UPS 输出电压 ${outputV}，电量 ${socText}`
    : mode === 'charging'
      ? `外部适配器 ${inputV} 经 US3000 向 NAS 供电并给四串电池补电，UPS 输出电压 ${outputV}，电量 ${socText}`
      : mode === 'online'
        ? `外部适配器 ${inputV} 经 US3000 向 NAS 供电，UPS 输出电压 ${outputV}，电量 ${socText}`
        : mode === 'stale' ? '供电路径等待实时数据' : '当前供电路径未确认';

  return (
    <figure className="power-flow-hero" data-mode={mode}>
      <div className="power-flow-compact" role="img" aria-label={ariaLabel}>
        <div className="compact-flow-node"><span>外部适配器</span><strong>{inputV}</strong></div>
        <ChevronRight aria-hidden="true" size={12} className={isExternal ? 'compact-path-ac' : 'compact-path-off'} />
        <div className="compact-flow-node"><span>US3000</span><strong>{socText}</strong><small>{packStatus}</small></div>
        <ChevronRight aria-hidden="true" size={12} className={isBattery ? 'compact-path-battery' : isExternal ? 'compact-path-ac' : 'compact-path-off'} />
        <div className="compact-flow-node"><span>UPS 输出电压</span><strong>{outputV}</strong><small>供电至 NAS</small></div>
      </div>
      <svg viewBox="0 0 760 194" role="img" aria-label={ariaLabel} className="power-flow-svg">
        <defs>
          <linearGradient id="us3000-chassis-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="var(--chassis-top)" />
            <stop offset="55%" stopColor="var(--chassis-mid)" />
            <stop offset="100%" stopColor="var(--chassis-bot)" />
          </linearGradient>
          <linearGradient id="us3000-bezel-grad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--bezel-top)" />
            <stop offset="100%" stopColor="var(--bezel-bot)" />
          </linearGradient>
        </defs>

        {/* Left Node: AC/DC Power Adapter */}
        <g className={`flow-node ${isExternal ? 'is-active' : 'is-inactive'}`}>
          <rect x="18" y="44" width="164" height="92" rx="12" className="flow-card" />
          <text x="34" y="68" className="flow-kicker">DC IN · 5525</text>
          <text x="34" y="92" className="flow-title">外部适配器</text>
          <text x="34" y="120" className="flow-val">{inputV}</text>
          {/* Plug terminal */}
          <rect x="180" y="83" width="8" height="14" rx="2" className="flow-terminal" />
        </g>

        {/* Path: Adapter -> US3000 */}
        <g className="flow-wire-group">
          <path d="M 188 90 L 258 90" className="flow-wire-bg" />
          <path
            d="M 188 90 L 258 90"
            className={`flow-wire-active ${mode === 'online' || mode === 'charging' ? 'is-flowing flow-ac' : 'is-inactive'}`}
          />
          <circle cx="192" cy="90" r="3" className={`flow-dot ${mode === 'online' || mode === 'charging' ? 'dot-ac' : 'dot-off'}`} />
          <circle cx="254" cy="90" r="3" className={`flow-dot ${mode === 'online' || mode === 'charging' ? 'dot-ac' : 'dot-off'}`} />
          <text x="223" y="79" textAnchor="middle" className="flow-wire-label">
            {isBattery ? '断电隔离' : isExternal ? '直通输入' : '待确认'}
          </text>
        </g>

        {/* US3000 enclosure and desktop stand illustration */}
        <g className="flow-us3000">
          {/* Matte black desktop stand/cradle */}
          <path d="M 272 152 L 488 152 L 494 164 L 266 164 Z" className="us3000-stand" />
          <rect x="262" y="162" width="236" height="7" rx="3" className="us3000-stand-base" />

          {/* Left dark port face bezel */}
          <rect x="262" y="28" width="28" height="126" rx="6" fill="url(#us3000-bezel-grad)" className="us3000-bezel" />
          {/* Power button */}
          <rect x="270" y="40" width="12" height="14" rx="3" className="us3000-port-recess" />
          <line x1="276" y1="44" x2="276" y2="50" className="us3000-btn-mark" />
          {/* Pinhole status LED */}
          <circle cx="276" cy="64" r="3.2" className={`us3000-led led-${mode}`} />
          {/* DC IN 5525 port */}
          <circle cx="276" cy="90" r="6" className="us3000-port-recess" />
          <circle cx="276" cy="90" r="2" className="us3000-port-pin" />
          {/* USB-C port */}
          <rect x="273" y="109" width="6" height="14" rx="3" className="us3000-port-recess" />
          {/* Tethered DC OUT strain relief */}
          <rect x="271" y="133" width="10" height="9" rx="2" className="us3000-port-recess" />

          {/* Main Space-Gray Anodized Metallic Unibody */}
          <rect x="284" y="28" width="214" height="126" rx="8" fill="url(#us3000-chassis-grad)" className="us3000-body" />
          {/* Subtle top/bottom chamfer highlight */}
          <line x1="290" y1="30" x2="492" y2="30" className="us3000-chamfer" />

          {/* Model marking & Live Telemetry Window inside Chassis */}
          <text x="298" y="49" className="us3000-wordmark">UGREEN · US3000</text>
          <text x="484" y="49" textAnchor="end" className="us3000-specmark">4S · 43.2 Wh</text>

          {/* 4-cell internal pack gauge */}
          <g transform="translate(298, 60)">
            <rect x="0" y="0" width="186" height="54" rx="7" className="us3000-bay" />
            {[0, 1, 2, 3].map(idx => {
              const cellV = current?.cells?.[idx];
              return (
                <g key={idx} transform={`translate(${8 + idx * 43.5}, 8)`}>
                  <rect
                    x="0"
                    y="0"
                    width="39.5"
                    height="38"
                    rx="4"
                    className={`us3000-cell-slot ${pathKnown && finite(cellV) ? `cell-fill-${mode}` : 'cell-empty'}`}
                  />
                  <text x="19.75" y="15" textAnchor="middle" className="us3000-cell-id">0{idx + 1}</text>
                  <text x="19.75" y="30" textAnchor="middle" className="us3000-cell-v">
                    {finite(cellV) ? cellV.toFixed(2) : '—'}
                  </text>
                </g>
              );
            })}
          </g>

          {/* Pack summary row inside unit */}
          <text x="298" y="136" className="us3000-pack-meta">
            {packStatus}
          </text>
          <text x="484" y="136" textAnchor="end" className="us3000-pack-volt">
            {packV} {soc !== null ? `· ${soc.toFixed(0)}%` : ''}
          </text>

          {/* Internal charge branch cue when charging */}
          {mode === 'charging' && (
            <path d="M 391 124 L 391 114" className="us3000-charge-arrow" />
          )}
        </g>

        {/* Path: US3000 DC OUT -> NAS */}
        <g className="flow-wire-group">
          <path d="M 498 90 L 570 90" className="flow-wire-bg" />
          <path
            d="M 498 90 L 570 90"
            className={`flow-wire-active ${mode === 'battery' ? 'is-flowing flow-bat' : mode === 'online' || mode === 'charging' ? 'is-flowing flow-ac' : 'is-inactive'}`}
          />
          <circle cx="502" cy="90" r="3" className={`flow-dot ${isBattery ? 'dot-bat' : isExternal ? 'dot-ac' : 'dot-off'}`} />
          <circle cx="566" cy="90" r="3" className={`flow-dot ${isBattery ? 'dot-bat' : isExternal ? 'dot-ac' : 'dot-off'}`} />
          <text x="534" y="79" textAnchor="middle" className="flow-wire-label">
            {isBattery ? '12 V 稳压' : 'DC OUT'}
          </text>
        </g>

        {/* Right Node: NAS Protected Load */}
        <g className={`flow-node ${pathKnown ? 'is-active' : 'is-inactive'}`}>
          <rect x="572" y="44" width="170" height="92" rx="12" className={`flow-card ${mode === 'battery' ? 'card-battery' : ''}`} />
          <text x="588" y="68" className="flow-kicker">供电至 NAS</text>
          <text x="588" y="92" className="flow-title">UPS 输出电压</text>
          <text x="588" y="120" className={`flow-val ${isBattery ? 'val-bat' : ''}`}>{outputV}</text>
          {/* Plug terminal */}
          <rect x="564" y="83" width="8" height="14" rx="2" className="flow-terminal" />
        </g>

        {/* USB-C Telemetry Tap indicator */}
        <g className="flow-telemetry-tap">
          <path d="M 273 116 L 240 116 L 240 178 L 578 178 L 578 136" className="flow-usb-line" />
          <rect x="338" y="168" width="144" height="19" rx="9.5" className="flow-usb-pill" />
          <text x="410" y="181" textAnchor="middle" className="flow-usb-text">USB-C 只读遥测</text>
        </g>
      </svg>
    </figure>
  );
}

export function US3000Blueprint() {
  return (
    <figure className="us3000-blueprint">
      <svg viewBox="0 0 760 264" role="img" aria-label="US3000 机身尺寸与接口示意图。拆解样机机身约 121 × 80 × 30 毫米，不含底座。侧面有电源键、状态灯、DC 5525 输入、USB-C 和自带 DC 输出线。" className="blueprint-svg">
        <defs>
          <pattern id="bp-grid" width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="0.8" className="bp-grid-dot" />
          </pattern>
        </defs>
        <rect x="0" y="0" width="760" height="264" rx="12" fill="url(#bp-grid)" className="bp-bg" />

        {/* Left: enclosure with stand shown for orientation */}
        <g transform="translate(52, 26)">
          <text x="0" y="0" className="bp-section-title">主视图 · 含桌面立式底座</text>

          <line x1="16" y1="22" x2="274" y2="22" className="bp-dim-line" />
          <line x1="16" y1="15" x2="16" y2="38" className="bp-dim-tick" />
          <line x1="274" y1="15" x2="274" y2="38" className="bp-dim-tick" />
          <rect x="107" y="12" width="76" height="18" rx="4" className="bp-dim-bg" />
          <text x="145" y="25" textAnchor="middle" className="bp-dim-text">约 121 mm</text>

          <line x1="302" y1="42" x2="302" y2="206" className="bp-dim-line" />
          <line x1="280" y1="42" x2="308" y2="42" className="bp-dim-tick" />
          <line x1="280" y1="206" x2="308" y2="206" className="bp-dim-tick" />
          <rect x="284" y="114" width="60" height="20" rx="4" className="bp-dim-bg" />
          <text x="314" y="128" textAnchor="middle" className="bp-dim-text">约 80 mm</text>

          {/* Stand */}
          <path d="M 24 202 L 266 202 L 274 214 L 16 214 Z" className="bp-stand" />
          <rect x="10" y="212" width="270" height="8" rx="3" className="bp-stand" />

          {/* Left bezel + metallic body */}
          <rect x="16" y="42" width="24" height="162" rx="5" className="bp-bezel" />
          <rect x="34" y="42" width="240" height="162" rx="7" className="bp-chassis" />
          <text x="154" y="70" textAnchor="middle" className="bp-logo">UGREEN</text>

          {/* Cutaway 4 x 18650 cells */}
          {[0, 1, 2, 3].map(idx => (
            <g key={idx} transform={`translate(${54 + idx * 50}, 86)`}>
              <rect x="0" y="0" width="42" height="94" rx="6" className="bp-cell-cutaway" />
              <rect x="13" y="-4" width="16" height="4" rx="1" className="bp-cell-cap" />
              <text x="21" y="44" textAnchor="middle" className="bp-cell-text">18650</text>
              <text x="21" y="60" textAnchor="middle" className="bp-cell-sub">3000mAh</text>
            </g>
          ))}
          <text x="154" y="196" textAnchor="middle" className="bp-note">样机机身尺寸 · 约 439 g</text>
        </g>

        {/* Right: port face */}
        <g transform="translate(432, 26)">
          <text x="0" y="0" className="bp-section-title">接口面板侧视图</text>

          {/* Thickness dimension line */}
          <line x1="12" y1="22" x2="72" y2="22" className="bp-dim-line" />
          <line x1="12" y1="15" x2="12" y2="38" className="bp-dim-tick" />
          <line x1="72" y1="15" x2="72" y2="38" className="bp-dim-tick" />
          <rect x="18" y="12" width="48" height="18" rx="4" className="bp-dim-bg" />
          <text x="42" y="25" textAnchor="middle" className="bp-dim-text">约 30 mm</text>

          {/* Port face silhouette */}
          <rect x="12" y="42" width="60" height="162" rx="8" className="bp-bezel" />
          <rect x="4" y="202" width="76" height="14" rx="3" className="bp-stand" />

          {/* 1. Power Button */}
          <rect x="33" y="55" width="18" height="20" rx="4" className="bp-port" />
          <line x1="42" y1="60" x2="42" y2="70" className="us3000-btn-mark" />
          <line x1="55" y1="65" x2="96" y2="65" className="bp-callout-line" />
          <text x="104" y="69" className="bp-callout-text">电源键</text>

          {/* 2. Status LED */}
          <circle cx="42" cy="91" r="4" className="bp-led" />
          <line x1="50" y1="91" x2="96" y2="91" className="bp-callout-line" />
          <text x="104" y="95" className="bp-callout-text">指示灯（充电白灯闪烁）</text>

          {/* 3. DC IN 5525 */}
          <circle cx="42" cy="120" r="10" className="bp-port" />
          <circle cx="42" cy="120" r="3" className="bp-port-pin" />
          <line x1="56" y1="120" x2="96" y2="120" className="bp-callout-line" />
          <text x="104" y="124" className="bp-callout-text">DC IN 5525（12 / 19 / 20 V）</text>

          {/* 4. USB-C */}
          <rect x="37" y="143" width="10" height="19" rx="5" className="bp-port" />
          <line x1="52" y1="152" x2="96" y2="152" className="bp-callout-line" />
          <text x="104" y="156" className="bp-callout-text">USB-C（接 NAS 通讯监控）</text>

          {/* 5. Tethered DC OUT */}
          <rect x="34" y="175" width="16" height="16" rx="3" className="bp-port" />
          <line x1="54" y1="183" x2="96" y2="183" className="bp-callout-line" />
          <text x="104" y="187" className="bp-callout-text">DC OUT 自带输出线</text>
        </g>
      </svg>
    </figure>
  );
}
