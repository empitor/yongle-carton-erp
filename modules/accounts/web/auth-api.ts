// 登录页和账号菜单的请求：建第一个管理员、登录、申请账号、忘记密码、改自己的密码、退出登录。
import type { AccountApi } from '../shared/index';
import { parseSession } from '../shared/session-state.js';
import { pageHref, userError } from '../../core/shared/index';
import { call, readJson, request, retryWhenBusy, serviceUnavailable, textField } from '../../core/web/index';
import type { AccountsWebForApp } from './sockets/accounts-web-for-app';

const account = call<AccountApi>();
type LoginAction = 'setup' | 'login' | 'apply' | 'forgot';
type LoginBody<P extends LoginAction> = AccountApi[`POST /auth/${P}`]['body'];

/**
 * 登录页的请求（还没登录，带的是登录页拿到的页面凭证）。登录失败是正常的 401，这里不通知回登录页；
 * 网关错误页读不出 JSON 时说服务暂时不可用。网断时 request 已经换成中文“连不上服务器，请检查网络后再试。”；
 * 服务器正忙时停一下自动再试一次，第二次还忙才显示（retryWhenBusy），按钮一直是“正在……”。
 * 正文按接口表（AccountApi）核对，字段写错编译不过。
 */
async function authPost<P extends LoginAction>(path: P, csrf: string, body: LoginBody<P>): Promise<void> {
  const response = await retryWhenBusy(() =>
    request('/api/auth/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-ERP-Auth-Token': csrf },
      body: JSON.stringify(body),
    }),
  );
  if (response.ok) return;
  const message = textField(await readJson(response), 'message');
  throw new Error(userError(message || (response.status >= 500 ? serviceUnavailable : '操作失败，请刷新后重试。')));
}

/** 改自己的密码（右上角“修改密码”和临时密码登录后的强制改密） */
const changePassword = (current: string, password: string) =>
  account('POST /auth/password', { body: { current, password } });

/** 退出当前账号。下一个登录的人可能没有当前页面的权限，所以回到首页。 */
async function signOut() {
  await account('POST /auth/logout', { body: {} });
  history.replaceState(null, '', pageHref('dashboard'));
  location.reload();
}

/** 超级管理员模式切换后，由页面通知其他组件重新读会话。 */
const changeSuperMode = (enter: boolean, password: string) =>
  enter
    ? account('POST /auth/super-admin/:action', { params: { action: 'enter' }, body: { password } })
    : account('POST /auth/super-admin/:action', { params: { action: 'exit' }, body: {} });

/** 读当前会话，页面轮询时静默，主动读取时沿用通用请求的错误处理。 */
const readSession = ({ signal, quiet }: { signal?: AbortSignal; quiet?: boolean } = {}) =>
  request('/api/auth/state', { cache: 'no-store', ...(signal ? { signal } : {}) }, { quiet });

export const accountsWebForApp: AccountsWebForApp = {
  setup: (csrf: string, body: LoginBody<'setup'>) => authPost('setup', csrf, body),
  login: (csrf: string, body: LoginBody<'login'>) => authPost('login', csrf, body),
  apply: (csrf: string, body: LoginBody<'apply'>) => authPost('apply', csrf, body),
  forgot: (csrf: string, body: LoginBody<'forgot'>) => authPost('forgot', csrf, body),
  changePassword,
  signOut,
  changeSuperMode,
  session: { read: readSession, parse: parseSession },
};
