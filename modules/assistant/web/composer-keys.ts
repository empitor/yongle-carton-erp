import { imeKey } from '../../core/web/index';

/** 输入框按下的键里，判断要不要发送用到的几项（React 键盘事件和浏览器原生的都有这几项） */
export type PressedKey = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** 输入法正在选字：这时的回车是上屏，不是发送 */
  isComposing: boolean;
  /** 按键码：Safari 用回车上屏时只有它还是输入法的 229（判断在 modules/core/web/ime-keys.ts） */
  keyCode: number;
};

/**
 * 这次按键是不是“回车发送”：电脑上单按回车。
 * Shift+回车换行；Ctrl、Cmd、Alt 加回车交给浏览器；手机键盘没有 Shift，回车保持换行；输入法上屏的回车不算。
 */
export function sendsOnEnter(pressed: PressedKey, phone: boolean) {
  const plain = !pressed.shiftKey && !pressed.ctrlKey && !pressed.metaKey && !pressed.altKey;
  return pressed.key === 'Enter' && plain && !imeKey(pressed) && !phone;
}
