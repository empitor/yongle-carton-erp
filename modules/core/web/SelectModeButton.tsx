import { useLayoutEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useIsPhone } from './phone';
import { enterSelectMode, leaveSelectMode, useSelectMode } from './select-mode';

/** 挂着的“选择”按钮，先挂的在前。一页只显示一个：有工具栏里的就用第一个工具栏里的，没有才用列表自己带的（fallback） */
type Mounted = { fallback: boolean };
const mounted: Mounted[] = [];
const listeners = new Set<() => void>();
const changed = () => {
  for (const fn of [...listeners]) fn();
};
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
};

/** 这个按钮是不是这页要显示的那一个（还一个都没挂上时都算是，挂上后马上收成一个，不等画出来） */
function useShownOnPage(fallback: boolean) {
  const [me] = useState<Mounted>(() => ({ fallback }));
  useLayoutEffect(() => {
    mounted.push(me);
    changed();
    return () => {
      mounted.splice(mounted.indexOf(me), 1);
      changed();
    };
  }, [me]);
  const shown = () => {
    if (!mounted.length) return true;
    const toolbars = mounted.filter((m) => !m.fallback);
    return (toolbars.length ? toolbars : mounted)[0] === me;
  };
  return useSyncExternalStore(subscribe, shown, shown);
}

/**
 * 手机上进出列表“选择”模式的按钮（见 select-mode.ts）：主区域里有能勾选的列表才出，没进入写“选择”，进入后写“完成”。
 * ListToolbar 自带；没有工具栏的列表（归档页里的订单、客户、产品）由 BusinessRecords 带一个 fallback，有工具栏时它不出；
 * frame 给按钮套一层外框（BusinessRecords 套工具栏的外框），按钮不出时外框也不出。
 * 电脑上不出（勾选框一直在）。
 */
export function SelectModeButton({
  fallback = false,
  frame = (button) => button,
}: {
  fallback?: boolean;
  frame?: (button: ReactNode) => ReactNode;
}) {
  const phone = useIsPhone();
  const { available, active } = useSelectMode();
  const shown = useShownOnPage(fallback);
  if (!phone || !available || !shown) return null;
  return frame(
    <button
      type="button"
      className="secondary select-mode-toggle"
      aria-pressed={active}
      onClick={active ? leaveSelectMode : enterSelectMode}
    >
      {active ? '完成' : '选择'}
    </button>,
  );
}
