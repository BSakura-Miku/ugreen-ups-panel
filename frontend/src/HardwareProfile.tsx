import { ChevronRight, Cpu, ShieldCheck, Zap } from 'lucide-react';
import { US3000Blueprint } from './US3000Visual';

const protections = [
  '断电保护', '短路保护', '过热保护',
  '过充保护', '过流保护', '过放保护',
  '过压保护', '浪涌保护', '防供电闪断',
];

const specs = [
  ['43.2 Wh', '整机标称 14.4 V · 3000 mAh'],
  ['4S · 3 Ah', '4 × 3000 mAh 串联（宣传 12000 mAh）'],
  ['12 V / 10 A', '电池供电额定输出 · 120 W Max'],
  ['约 121 × 80 × 30 mm', '拆解样机的机身尺寸 · 不含底座'],
  ['约 439 g', '拆解样机重量'],
  ['0 s', '产品标称切换时间'],
];

const chips = [
  ['GD32F303RCT6', '整机控制', 'GigaDevice · Cortex-M4'],
  ['CBM8580KV6NT', '电池管理', 'Chipsea · 多串锂电池监测与保护'],
  ['TPS55289', '升降压转换', 'Texas Instruments · 同步升降压'],
  ['SC8002', '降压控制', 'Southchip · 同步降压控制器'],
  ['LM74610-Q1', '理想二极管控制', 'Texas Instruments · 电源路径控制'],
];

export default function HardwareProfile() {
  return (
    <section className="hardware-page">
      <article className="panel hardware-hero">
        <div className="hardware-intro">
          <div>
            <div className="hardware-badges">
              <span className="hardware-badge">型号 US3000</span>
              <span className="hardware-badge">官方编码 45617</span>
              <span className="hardware-badge">实测组合 DXP4800 Plus</span>
            </div>
            <h2>UGREEN US3000 直流 UPS</h2>
            <p>串联锂电池管理负责储能与通讯监测，独立电源路径负责市电直通与断电无缝切入 12 V 稳压输出。</p>
          </div>
          <div className="hardware-ratings">
            <div className="hardware-rating">
              <strong>120<span>W</span></strong>
              <span>额定最大输出</span>
            </div>
            <div className="hardware-rating">
              <strong>0<span>s</span></strong>
              <span>标称切换时间</span>
            </div>
          </div>
        </div>
        <US3000Blueprint />
      </article>

      <div className="spec-strip">
        {specs.map(([value, label]) => (
          <div key={label} className="panel spec-card">
            <strong>{value}</strong>
            <span>{label}</span>
          </div>
        ))}
      </div>

      <article className="panel">
        <h3><Zap size={16} />供电结构与接口</h3>
        <div className="topology-row">
          <span>外部适配器 · DC 5525</span>
          <ChevronRight size={16} />
          <span>US3000 直通（12 / 19 / 20 V）</span>
          <ChevronRight size={16} />
          <span>NAS</span>
        </div>
        <div className="topology-row">
          <span>四串锂电池 · 43.2 Wh</span>
          <ChevronRight size={16} />
          <span>12 V / 10 A 稳压输出</span>
          <ChevronRight size={16} />
          <span>NAS</span>
        </div>
        <dl className="hardware-dl">
          <div><dt>输入接口</dt><dd>DC 5525 圆口（12 V⎓10 A · 19 V⎓7.9 A · 20 V⎓7 A，复用 NAS 原装适配器）</dd></div>
          <div><dt>输出接口</dt><dd>机身自带 DC 输出线，拆解样机线长约 28 cm。电池模式额定输出 12 V⎓10 A，最高 120 W。</dd></div>
          <div><dt>通讯接口</dt><dd>使用 USB-A 转 USB-C 数据线连接 NAS。NAS 的 UPS 服务负责联动保护，本面板只读取数据。</dd></div>
        </dl>
        <p className="muted">直通与稳压路径依据本机切换记录与产品规格；使用市电直通时，输出电压跟随适配器电压。</p>
      </article>

      <article className="panel">
        <h3><ShieldCheck size={16} />九重防护、适配机型与包装清单</h3>
        <div className="protection-grid" aria-label="九重安全防护">
          {protections.map(item => <span key={item} className="protection-pill">{item}</span>)}
        </div>
        <dl className="hardware-dl">
          <div><dt>绿联中国商品页列出的机型</dt><dd>DH2600、DX4600 系列、DXP4800 系列、DXP480T Plus。系统要求见商品页。</dd></div>
          <div><dt>产品适配与本面板实测</dt><dd>绿联国际站另列有 DXP2800 搭配 US3000 的套餐。本面板在 DXP4800 Plus 与 US3000 的组合上验证。</dd></div>
          <div><dt>包装清单</dt><dd>US3000 主机（含自带输出线）、桌面底座支架、USB-A 转 USB-C 数据线、说明书（不含电源适配器）</dd></div>
        </dl>
        <p className="muted">适配范围与功能说明来自绿联官方商品页面，非本面板在线扫描结果。</p>
      </article>

      <article className="panel">
        <h3>电池与内部结构</h3>
        <dl className="hardware-dl">
          <div><dt>电芯型号</dt><dd>SunPower INR18650-3000 × 4 串联</dd></div>
          <div><dt>单节标称</dt><dd>3.7 V · 3000 mAh（电芯串联标称合计 14.8 V / 44.4 Wh）</dd></div>
          <div><dt>整机电池标称</dt><dd>14.4 V · 3000 mAh（即 43.2 Wh；串联后容量仍为 3 Ah）</dd></div>
          <div><dt>内部结构</dt><dd>控制板与功率板分层布置，电池组带多路采样与独立温度探头</dd></div>
        </dl>
        <p className="muted">器件与内部结构来自拆解样机与官方产品规格，不代表已通过 USB 读取到本机芯片序列号；43.2 Wh 不等同于实测可用放电能量。</p>
        <div className="source-links">
          <a href="https://www.lulian.cn/product/1227.html" target="_blank" rel="noreferrer">绿联官方商品页 ↗</a>
          <a href="https://www.chongdiantou.com/archives/1749216234051.html" target="_blank" rel="noreferrer">充电头网拆解 ↗</a>
          <a href="https://ai.ugreen.com/products/ugreen-nas-backup-power-120w-12000mah" target="_blank" rel="noreferrer">UGREEN 国际规格 ↗</a>
          <a href="https://www.ti.com/product/TPS55289" target="_blank" rel="noreferrer">TI 器件资料 ↗</a>
        </div>
      </article>

      <article className="panel">
        <h3><Cpu size={16} />核心器件（拆解样机参考）</h3>
        <div className="chip-list">
          {chips.map(([name, role, detail]) => (
            <div key={name}>
              <Cpu size={18} />
              <strong>{name}</strong>
              <span>{role}</span>
              <small>{detail}</small>
            </div>
          ))}
        </div>
      </article>
    </section>
  );
}
