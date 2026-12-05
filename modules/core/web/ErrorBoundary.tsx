import { Component, type ErrorInfo, type ReactNode } from 'react';
import { pageHref } from '../shared/index';
import { reportPageProblem } from './problem-report';

type Props = {
  children: ReactNode;
  /**
   * 包住登录后整个外壳的那一层（src/App.tsx）传当前地址：外壳整块换成提示，地址变了（点“回到今日”、浏览器后退）再试一次；
   * 没出错时地址变了不重建。外壳里每一页那层不传，用 key 换页重来。
   */
  route?: string;
};

/**
 * 页面出错时的兜底：只把出错的这一页换成提示，顶栏、侧栏照常能用，换一页就恢复。
 * 以前没有兜底，一处渲染出错整站白屏、切页也恢复不了，只能刷新。
 * 用法：<ErrorBoundary key={页面}>…</ErrorBoundary>，换页面时 key 变了就重新来；包住整个外壳的那层见 route。
 */
export default class ErrorBoundary extends Component<Props, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('页面出错', error, info.componentStack);
    reportPageProblem({ kind: 'script', message: error.message || '页面出错' });
  }
  override componentDidUpdate(previous: Props) {
    if (this.state.error && previous.route !== this.props.route) this.setState({ error: null });
  }
  /** 回到今日；整个外壳那层本来就在今日时地址不变，直接再试一次 */
  private goHome(whole: boolean) {
    location.hash = pageHref('dashboard');
    if (whole) this.setState({ error: null });
  }
  override render() {
    if (!this.state.error) return this.props.children;
    const whole = this.props.route !== undefined;
    return (
      <section className="page-error panel" role="alert">
        <h2>{whole ? '页面出错了' : '这个页面出错了'}</h2>
        <p>
          {whole
            ? '侧栏和顶栏也没能显示。可以先回到今日再试，或者重新加载；'
            : '别的页面不受影响。可以重新加载这一页，或者先去别的页面；'}
          问题一直出现请把下面这句话告诉管理员。
        </p>
        <p className="page-error-detail">{this.state.error.message}</p>
        <div className="page-error-actions">
          <button type="button" className="secondary" onClick={() => this.goHome(whole)}>
            回到今日
          </button>
          <button type="button" className="primary" onClick={() => location.reload()}>
            重新加载
          </button>
        </div>
      </section>
    );
  }
}
