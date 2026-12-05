import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { registerBackLayer } from './back-layers';
import { PHONE_QUERY } from './phone';

/*
 * 手机列表的“选择”模式（全站一份，都在基础里，不对外出口）：手机上列表变卡片后勾选框平时不显示，
 * 点“选择”（SelectModeButton）进入，卡片前面出现勾选框、点卡片就是勾选（DataRow），点“完成”或选择条“清除选择”退出并清掉勾选。
 * - 能不能进：页面主区域（main）里有没有带勾选框的列表行。DataRow 挂着时自己报（useSelectableRow），
 *   DataTable 的 check、BusinessRecords、财务台账自己拼的勾选列都是 DataRow 画的；列表卸了（换页、空了）自然退出。
 * - 进入后在 <html> 上标 data-select-mode，src/mobile/mobile.css 据此显示勾选列（装配标的 m-check）；
 *   算一层返回键（安卓返回先退出选择模式；在它之后开的窗口、详情在它上面，先关）；换页（地址的 # 变了）、
 *   窗口变宽到电脑版式也退出（有缓存的列表换页时新页的行和旧页的行同一次提交换掉，光靠行卸掉认不出换页）。
 * 勾选本身各列表自己管，这里只登记各选择条的“清除”。
 */

type State = { available: boolean; active: boolean };

let state: State = { available: false, active: false };
const listeners = new Set<() => void>();
const clears = new Set<{ clear: () => void }>();
/** 进入时挂上的：返回键那一层、窗口变宽时退出（不在选择模式里时没有） */
let detach: (() => void) | null = null;

/** 进入选择模式时挂上返回键层、跟着换页和窗口宽度，返回撤掉的函数 */
function attach() {
  const offLayer = registerBackLayer({ close: leaveSelectMode, busy: () => false, abovePage: () => false });
  // 非渲染场景（测试）没有 window、document
  const win = typeof window === 'undefined' ? undefined : window;
  const query = win?.matchMedia?.(PHONE_QUERY);
  const root = typeof document === 'undefined' ? undefined : document.documentElement;
  const widened = () => {
    if (!query?.matches) leaveSelectMode();
  };
  query?.addEventListener('change', widened);
  win?.addEventListener('hashchange', leaveSelectMode);
  root?.toggleAttribute('data-select-mode', true);
  return () => {
    offLayer();
    query?.removeEventListener('change', widened);
    win?.removeEventListener('hashchange', leaveSelectMode);
    root?.toggleAttribute('data-select-mode', false);
  };
}

function update(next: State) {
  if (next.available === state.available && next.active === state.active) return;
  const leaving = state.active && !next.active,
    entering = !state.active && next.active;
  state = next;
  if (entering) detach = attach();
  if (leaving) {
    detach?.();
    detach = null;
    for (const c of [...clears]) c.clear();
  }
  for (const fn of [...listeners]) fn();
}

/** 主区域里有没有能勾选的列表行；没有了就退出选择模式 */
export function setSelectAvailable(available: boolean) {
  update({ available, active: available && state.active });
}

/** 进入选择模式（主区域里没有能勾选的列表行时不进） */
export function enterSelectMode() {
  if (state.available) update({ ...state, active: true });
}

/** 退出选择模式，清掉各选择条的勾选（没在选择模式里什么都不做） */
export function leaveSelectMode() {
  update({ ...state, active: false });
}

/** 事件里同步看现在是不是在选择模式（DataRow 点行时用） */
export const isSelecting = () => state.active;

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};
const snapshot = () => state;

/** 组件里读选择模式（能不能进、进没进） */
export function useSelectMode(): Readonly<State> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** 登记一个退出时调的清除函数，返回注销函数 */
export function registerSelectionClear(clear: () => void): () => void {
  const entry = { clear };
  clears.add(entry);
  return () => {
    clears.delete(entry);
  };
}

/** 选择条挂着时登记自己的“清除选择”，退出选择模式时一起清；clear 每次渲染取最新的 */
export function useSelectionClear(clear: () => void) {
  const latest = useRef(clear);
  useEffect(() => {
    latest.current = clear;
  });
  useEffect(() => registerSelectionClear(() => latest.current()), []);
}

/**
 * 这一行自己的勾选框。约定：勾选框是行里某一格的直接子元素（DataTable 的 check、SelectRow、财务台账自己拼的勾选列都是），
 * 而且行在页面主区域（main）里；窗口、详情面板里的表不算（scripts/ui-check/flow-mobile.mjs 守着）。
 */
export const rowCheckbox = (row: Element) =>
  row.closest('main') ? row.querySelector<HTMLInputElement>(':scope > td > input[type="checkbox"]') : null;

/** 带勾选框的列表行；翻页、换范围时同一次提交里先卸后挂，等这一轮走完再看是不是真没了 */
const rows = new Set<object>();
function markRow(row: object, selectable: boolean) {
  if (selectable) {
    rows.add(row);
    setSelectAvailable(true);
    return;
  }
  if (!rows.delete(row) || rows.size) return;
  queueMicrotask(() => {
    if (!rows.size) setSelectAvailable(false);
  });
}

/** 列表行挂着时报自己能不能勾（每次渲染重看：财务台账的勾选列随数据有无） */
export function useSelectableRow(row: RefObject<HTMLTableRowElement | null>) {
  const [token] = useState(() => ({}));
  useLayoutEffect(() => markRow(token, !!row.current && !!rowCheckbox(row.current)));
  useLayoutEffect(() => () => markRow(token, false), [token]);
}
