/** 判断一次按键是不是交给输入法的要用到的两项（React 键盘事件的 nativeEvent、浏览器原生的键盘事件都有） */
export type ImeKeyFacts = {
  /** 输入法正在选字（Chrome、火狐选字时按的键） */
  isComposing: boolean;
  /**
   * 浏览器交给输入法处理的键是 229。Safari（苹果手机、苹果电脑）选字时按回车上屏，先发选字结束
   * （compositionend）再发这次按键，isComposing 已经是假，只有按键码还是 229
   */
  keyCode: number;
};

/** 输入法处理的按键码 */
const IME_KEY_CODE = 229;

/**
 * 这次按键归输入法：选字中（Chrome、火狐），或刚用这次按键上屏（Safari）。
 * 输入框里按回车选中、发送、打开之前先问它，是就不当回车用（全站的下拉、全局搜索、助手输入框同一个判断）。
 */
export function imeKey(pressed: ImeKeyFacts) {
  return pressed.isComposing || pressed.keyCode === IME_KEY_CODE;
}
