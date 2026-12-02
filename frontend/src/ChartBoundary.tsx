import { Component } from 'react';
import type { ReactNode } from 'react';

export default class ChartBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <div className="chart-empty" role="status"><span>趋势图暂时无法加载。</span><button className="reload-chart" onClick={() => location.reload()}>重新加载页面</button></div>
      : this.props.children;
  }
}
