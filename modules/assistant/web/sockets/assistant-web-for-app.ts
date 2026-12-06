import type { UiComponent } from '../../../core/web/index';

/** 装配首屏就挂着的助手入口：顶栏入口、手机底部导航的“助手”图标（不带聊天面板，面板走 pages.ts） */
export type AssistantWebForApp = {
  /** 助手在界面上的名字（小甬小勒）：顶栏入口的字、提示和读屏 */
  displayName: string;
  /**
   * 顶栏要不要显示助手入口：收起方式选了“放到顶栏”时为 true，选悬浮小人时为 false。
   * 顶栏从首屏起就挂着，顺带在面板代码加载前记下“要打开”（点了入口、按了 Ctrl+J）
   */
  useTopbarEntry(): boolean;
  /** 小甬小勒两个精灵；still 是不动的小图标（手机底部导航） */
  YlSpirits: UiComponent<{ still?: boolean }>;
};
