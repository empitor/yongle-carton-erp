import { useEffect, useState } from 'react';
import { MINUTE_MS, financeViewer } from '../shared/index';
import { emit, listen } from './events';
import { readJson } from './read-body';
import { parseSessionState, readSessionResponse } from './slots';
import type { RecordSlotData } from './record-slot-data';

/* 登录状态：类型、能不能办业务，和请求时用的那份记下的登录状态（含页面凭证）。发请求在 http.ts。 */

export type AuthState = RecordSlotData['session'];
/** 能不能新建、办理业务单据：有业务编辑权限，或开着超级管理员模式。还没读到登录状态时算不能。 */
export function canEditBusiness(auth: Pick<AuthState, 'actor'> | null | undefined): boolean {
  return !!auth?.actor && (!!auth.actor.superAdminMode || auth.actor.permissions.includes('business:edit'));
}
/** 能不能看财务（财务页、详情里的财务段、到期应收应付）：规则在 modules/core/shared 的 financeViewer。还没读到登录状态时算不能。 */
export function canViewFinance(auth: Pick<AuthState, 'actor'> | null | undefined): boolean {
  return financeViewer(auth?.actor);
}
/** 只读账号从链接、搜索面板或别的页面点了新建、办理类入口时的提示。 */
export const readOnlyNotice = '当前账号只能查看，新建和办理单据需要业务编辑权限。';
/** 登录状态变了（登录、退出、改密码、切换超级管理员模式、接口回 401）：作废记下的登录状态，页面重新读。 */
export function authChanged() {
  forgetAuthState();
  emit('erp-auth-changed');
}
/**
 * 最近读到的登录状态（含页面凭证）。写入时直接用它的凭证，不必每次先读一遍；
 * 登录状态一变（authChanged）就作废，最多用一分钟。页面凭证在服务重启后会换，旧凭证被拒时重读一次（见 http.ts 的 sendWithAuth）。
 */
let knownAuth: { state: AuthState; at: number } | null = null;
const KNOWN_AUTH_FOR = MINUTE_MS;
/** at 是记下的时间（毫秒），默认现在 */
export function rememberAuthState(state: AuthState, at = Date.now()) {
  knownAuth = { state, at };
}
/** 忘掉记下的登录状态，下次带凭证的请求先重读。 */
export function forgetAuthState() {
  knownAuth = null;
}
/** 记下的登录状态还新、而且是登录着的就返回它；没登录的不算（可能刚在别的标签页登录了），要重读。 */
export function freshAuthState(): AuthState | null {
  return knownAuth?.state.actor && Date.now() - knownAuth.at < KNOWN_AUTH_FOR ? knownAuth.state : null;
}
/** 记下的登录状态里的页面凭证；没登录时是 null。 */
export function knownCsrf(): string | null {
  return knownAuth?.state.actor ? knownAuth.state.csrf : null;
}
/**
 * 页面用的登录状态，之后每 30 秒、回到窗口、登录状态一变都重读。起步就用记下的那份（freshAuthState：一分钟内、登录着的），
 * 按登录状态选字的地方不先闪一下“还没读到”；没登录的那份不用（可能刚在别的标签页登录了），从 null 起等重读。
 */
export function useAuthState() {
  const [state, setState] = useState<AuthState | null>(freshAuthState);
  useEffect(() => {
    let active = true;
    const load = () => {
      readSessionResponse({ quiet: true })
        .then((r) => {
          if (!r.ok) throw new Error('登录状态没读到：' + r.status);
          return readJson(r);
        })
        .then((body) => {
          // 网关错误页读不出登录状态时保留上一次的，不把页面当成已退出
          const s = parseSessionState(body);
          if (s) rememberAuthState(s);
          if (active && s) setState(s);
        })
        .catch(() => {
          // 定时、回到窗口时重读失败，保留上一次的状态，下次再读。
        });
    };
    load();
    const stopAuthChanged = listen('erp-auth-changed', load);
    window.addEventListener('focus', load);
    const timer = setInterval(load, 30000);
    return () => {
      active = false;
      clearInterval(timer);
      stopAuthChanged();
      window.removeEventListener('focus', load);
    };
  }, []);
  return state;
}
