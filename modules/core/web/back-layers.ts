import { useEffect, useRef, useState } from 'react';

/*
 * 安卓 App 的返回键按层级关窗用的弹层登记（入口在 src/app-bridge.ts）：
 * 弹窗、详情面板、助手窗口、菜单这类“一层”打开时登记自己的关闭函数（和 × 同一个）和是不是正在提交，关掉时注销。
 * 登记的层都挂在页面最外层（document.body 下）或只在打开时挂上，挂着就看得见，不另判断。
 * 浏览器和 Windows 外壳里登记了也没人调，行为不变。
 *
 * 上下次序照屏幕上叠的样子：
 * - 先比盖不盖在页面上面（abovePage）：放进浏览器顶层的菜单和下拉、展开的助手（z-index 高过页面上所有弹层），
 *   在页面上的窗口、详情、浮层之上，不管谁先开。手机上全屏的助手下面后开的窗口看不见，返回键先关助手。
 * - 同一档按开的先后，后开的在上面。开的先后在渲染时取号，不按登记先后：同一次渲染里挂上父子两层时，
 *   父组件先渲染、子组件后渲染，effect 却是子组件的先跑，按登记先后会把父层排到上面。
 */

type Layer = {
  close: () => void;
  busy: () => boolean;
  /** 现在是不是盖在页面上的弹层上面；会变（助手自己的确认窗、附件预览盖住助手时就不是） */
  abovePage: () => boolean;
};
type Placed = Layer & { order: number };

const layers: Placed[] = [];
let lastOrder = 0;
/** 等弹层都关掉的（安卓 App 分享来的文件要等窗口关了再跳到 AI 导入） */
const waiting = new Set<() => void>();

/** 取下一个开的先后号：号越大开得越晚 */
export const nextBackLayerSeq = () => ++lastOrder;

/** 弹层都关了：等这一轮渲染走完（同一次提交里可能关一层、开一层）再看，还是没有才通知 */
function settle() {
  queueMicrotask(() => {
    if (layers.length) return;
    const due = [...waiting];
    waiting.clear();
    for (const fn of due) fn();
  });
}

/** 登记一层，返回注销函数。order 是开的先后号（nextBackLayerSeq），不给就按现在登记的算 */
export function registerBackLayer(layer: Layer, order = nextBackLayerSeq()): () => void {
  const placed = { ...layer, order };
  layers.push(placed);
  return () => {
    const at = layers.indexOf(placed);
    if (at < 0) return;
    layers.splice(at, 1);
    if (!layers.length) settle();
  };
}

/** 现在有没有开着的弹层 */
export const hasBackLayer = () => layers.length > 0;

/** 弹层都关掉后调一次 fn，返回取消函数 */
export function afterBackLayersClosed(fn: () => void): () => void {
  waiting.add(fn);
  return () => {
    waiting.delete(fn);
  };
}

/** 屏幕上最上面那一层：先比盖不盖在页面上面，再比开的先后 */
function topLayer() {
  const height = (l: Placed) => (l.abovePage() ? 1 : 0);
  let top: Placed | undefined;
  for (const l of layers) {
    if (!top || height(l) > height(top) || (height(l) === height(top) && l.order > top.order)) top = l;
  }
  return top;
}

/**
 * 关最上面一层：正在提交就不关、留在这一层（stayed）；否则调它自己的关闭函数（closed），
 * 未保存提醒之类由关闭函数自己处理。没有弹层返回 none。
 */
export function closeTopLayer(): 'closed' | 'stayed' | 'none' {
  const top = topLayer();
  if (!top) return 'none';
  if (top.busy()) return 'stayed';
  top.close();
  return 'closed';
}

/**
 * 组件里登记自己这一层。active 为假时不登记（例如菜单没打开）；abovePage 见文件开头。
 * close、busy、abovePage 每次渲染取最新的；开的先后在变成打开的那次渲染里取号。
 */
export function useBackLayer(
  close: () => void,
  options: { busy?: boolean; active?: boolean; abovePage?: boolean } = {},
) {
  const { busy = false, active = true, abovePage = false } = options;
  const latest = useRef({ close, busy, abovePage });
  useEffect(() => {
    latest.current = { close, busy, abovePage };
  });
  // 变成打开的那次渲染里取号（渲染时比对上一次的 active，不用 useMemo：它可能被丢掉重算，老层会排到上面）
  const [opened, setOpened] = useState(() => ({ active, order: active ? nextBackLayerSeq() : 0 }));
  if (opened.active !== active) setOpened({ active, order: active ? nextBackLayerSeq() : 0 });
  const order = opened.active === active ? opened.order : 0;
  useEffect(() => {
    if (!active) return;
    return registerBackLayer(
      {
        close: () => latest.current.close(),
        busy: () => latest.current.busy,
        abovePage: () => latest.current.abovePage,
      },
      order,
    );
  }, [active, order]);
}
