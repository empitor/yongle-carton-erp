/** 输入框按下的键里，判断要不要发送用到的几项（React 键盘事件和浏览器原生的都有这几项） */
export type PressedKey = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  /** 输入法正在选字：这时的回车是上屏，不是发送 */
  isComposing: boolean;
  /**
   * 浏览器交给输入法处理的键是 229。Safari（苹果手机、苹果电脑）选字时按回车上屏，先发选字结束
   * （compositionend）再发这次按键，isComposing 已经是假，只有按键码还是 229
   */
  keyCode: number;
};

/** 输入法处理的按键：选字中（Chrome、火狐）或刚用这次按键上屏（Safari） */
const COMPOSING_KEY_CODE = 229;

/**
 * 这次按键是不是“回车发送”：电脑上单按回车。
 * Shift+回车换行；Ctrl、Cmd、Alt 加回车交给浏览器；手机键盘没有 Shift，回车保持换行。
 */
export function sendsOnEnter(pressed: PressedKey, phone: boolean) {
  const plain = !pressed.shiftKey && !pressed.ctrlKey && !pressed.metaKey && !pressed.altKey;
  const composing = pressed.isComposing || pressed.keyCode === COMPOSING_KEY_CODE;
  return pressed.key === 'Enter' && plain && !composing && !phone;
}
