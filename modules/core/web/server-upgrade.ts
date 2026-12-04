import { useEffect } from 'react';
import { APP_VERSION } from '../shared/index';
import { afterBackLayersClosed, hasBackLayer } from './back-layers';

/*
 * 服务器升级以后，开着不关的页面（Windows 客户端收在托盘里的、浏览器里不关的标签页）还是旧的，
 * 旧的按需加载文件也没了，打开没加载过的页面会坏。这里发现服务器换了版本，在不丢没存内容的前提下自己刷新：
 * - 发现：请求入口（http.ts 的 request）每次拿到回答把版本头交给 noticeServerVersion（服务端只给登录了的回答带），
 *   和网页自己编进去的不一样就记下，又一样了（升级失败换回旧版）就清掉；按需加载的文件拿不到
 *   （Vite 的 vite:preloadError，多半就是服务器换了版本）也记下，这时还不知道版本号。
 * - 刷新：只在装配登记了“改动都在窗口里”的页面上、页面藏着、没有开着的弹层、没有没存的内容（离开提醒、
 *   组件登记的，如助手输入框里没发的话）、请求都停了一阵时自己刷新；
 *   别的情况只在页面上常驻一句提示（UpgradeNotice），等条件变了（弹层关掉、页面藏起来、请求停了）再看一次。
 *   全站只在 src/main.tsx 装一次 reloadAfterUpgrade。
 */

/** 服务器换成的版本：没发现是 null；按需加载的文件拿不到、还不知道版本号时是空字符串 */
let upgradedTo: string | null = null;
const listeners = new Set<() => void>();

function record(version: string | null) {
  upgradedTo = version;
  for (const fn of listeners) fn();
}

/** 请求入口拿到回答时调：版本头和网页自己的不一样就记下（同一个版本只记一次），又一样了就清掉；没带头的不算 */
export function noticeServerVersion(version: string | null) {
  if (!version) return;
  if (version === APP_VERSION) {
    if (upgradedTo !== null) record(null);
  } else if (version !== upgradedTo) record(version);
}

/** 服务器已升级的记录，给 useSyncExternalStore 用 */
export const serverUpgrade = {
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  current: () => upgradedTo,
};

/** 请求停了多久才算“停了一阵”：批量操作逐条发请求的空当比这短，不会在两条之间被刷掉 */
export const UPGRADE_QUIET_MS = 10_000;
let pending = 0;
let lastSettled = -Infinity;

/** 记着在途的请求（http.ts 的 request、读事件流的 readEventStream 经它）：有在途的、刚停下的都先不刷新 */
export async function inFlight<T>(work: Promise<T>): Promise<T> {
  pending++;
  try {
    return await work;
  } finally {
    pending--;
    lastSettled = Date.now();
  }
}

/** 组件登记着的“这里有没存的内容”（不在弹层里、也没设离开提醒的，如助手收起后输入框里没发的话） */
const unsavedHolders = new Set<object>();

/** 登记“有没存的内容”：登记着就不自动刷新；返回撤销函数。组件里用 useUnsavedContent */
export function holdUnsaved(): () => void {
  const holder = {};
  unsavedHolders.add(holder);
  return () => {
    unsavedHolders.delete(holder);
  };
}

/** 组件里登记：has 为真时算有没存的内容，变假或组件卸下时撤销（撤销后等页面下次藏起来再看） */
export function useUnsavedContent(has: boolean) {
  useEffect(() => (has ? holdUnsaved() : undefined), [has]);
}

export type UpgradeStep = 'reload' | 'after-layers' | 'after-quiet' | 'stay';

/**
 * 服务器已升级时这一刻怎么办（取值由调用方给）：
 * 这一页没登记能自动刷新（页面上直接改的、没登录的）、有没存的内容（离开提醒或组件登记的）、这一版已经刷新过一次（刷新后还是旧页面，
 * 再刷也一样，免得藏着时一直刷）→ 不刷，留着提示；开着登记了返回键的弹层 → 等都关掉再看；页面看得见 → 等藏起来；
 * 还有请求在途或刚停 → 等停一阵再看；都没有才马上刷新。
 */
export function upgradeStep(page: {
  autoReloadPage: boolean;
  unsaved: boolean;
  reloadedBefore: boolean;
  openLayers: boolean;
  hidden: boolean;
  quiet: boolean;
}): UpgradeStep {
  if (!page.autoReloadPage || page.unsaved || page.reloadedBefore) return 'stay';
  if (page.openLayers) return 'after-layers';
  if (!page.hidden) return 'stay';
  if (!page.quiet) return 'after-quiet';
  return 'reload';
}

/** 记下“已为哪个版本刷新过”（同一个标签页里跨刷新留着） */
const RELOADED_FOR = 'erp-reloaded-for-version';

/**
 * 装上发现升级后自己刷新的监听（全站一次）。autoReloadPage：现在这一页能不能自动刷新（装配按页面登记表答）。
 * 返回卸下的函数（页面一直开着不用卸，测试用）
 */
export function reloadAfterUpgrade(autoReloadPage: () => boolean) {
  let stopWaiting: (() => void) | null = null;
  const check = () => {
    stopWaiting?.();
    stopWaiting = null;
    const version = upgradedTo;
    if (version === null) return;
    const step = upgradeStep({
      autoReloadPage: autoReloadPage(),
      // 有没存改动的页面用 onbeforeunload 设离开提醒（如提示词设置页，modules/ai/web/usePromptPresets.ts）；
      // 别的经 useUnsavedContent 登记（如助手输入框）
      unsaved: window.onbeforeunload !== null || unsavedHolders.size > 0,
      reloadedBefore: sessionStorage.getItem(RELOADED_FOR) === version,
      openLayers: hasBackLayer(),
      hidden: document.visibilityState === 'hidden',
      quiet: pending === 0 && Date.now() - lastSettled >= UPGRADE_QUIET_MS,
    });
    if (step === 'after-layers') stopWaiting = afterBackLayersClosed(check);
    if (step === 'after-quiet') {
      const timer = setTimeout(check, UPGRADE_QUIET_MS);
      stopWaiting = () => clearTimeout(timer);
    }
    if (step !== 'reload') return;
    sessionStorage.setItem(RELOADED_FOR, version);
    location.reload();
  };
  // 不拦下它（preventDefault 了 Vite 会把这次按需加载当成拿到了空模块，页面报更看不懂的错）：
  // 照常交给页面的出错兜底，那里有“重新加载”
  const chunkMissing = () => {
    if (upgradedTo === null) record('');
  };
  listeners.add(check);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('vite:preloadError', chunkMissing);
  return () => {
    stopWaiting?.();
    listeners.delete(check);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('vite:preloadError', chunkMissing);
  };
}
