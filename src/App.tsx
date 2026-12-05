import { lazy, Suspense, useSyncExternalStore, type ReactNode } from 'react';
import { ErrorBoundary, useAuthState } from '../modules/core/web/index';
import LoginScreen from './LoginScreen';
import ForcedPasswordChange from './ForcedPasswordChange';

// 登录后的外壳（导航、顶栏、各页面、助手、插槽装配）按需加载：没登录时只下载登录页用到的
const Shell = lazy(() => import('./Shell'));

/** 外壳：登录前是登录页（临时密码登录的先改密码）；登录后是 Shell。 */
export default function App() {
  const session = useAuthState();
  // 还不知道登没登录、外壳还在下载时都是这块空白底（和登录页同一个底色）
  if (!session) return <div className="login-screen" />;
  // 还没改掉临时密码时当作未登录，业务数据都不加载。
  if (session.actor?.mustChangePassword) return <ForcedPasswordChange name={session.actor.name} />;
  if (!session.actor) return <LoginScreen auth={session} />;
  return (
    <ShellBoundary>
      <Suspense fallback={<div className="login-screen" />}>
        <Shell auth={session} actor={session.actor} />
      </Suspense>
    </ShellBoundary>
  );
}

const followHash = (change: () => void) => {
  window.addEventListener('hashchange', change);
  return () => window.removeEventListener('hashchange', change);
};
/**
 * 包住整个外壳的兜底：外壳下载不下来（服务器刚升级）或侧栏、顶栏、助手这些不在每页兜底里的地方出错时，整块换成提示，
 * 地址变了再试一次。每一页自己的兜底在外壳里（Shell.tsx 的 ShellPage、RecordPages）。
 * 单独一个组件读地址，换页时只有它重画，外壳不跟着重建。
 */
function ShellBoundary({ children }: { children: ReactNode }) {
  const route = useSyncExternalStore(followHash, () => location.hash);
  return <ErrorBoundary route={route}>{children}</ErrorBoundary>;
}
