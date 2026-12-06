import type { UiComponent } from '../../../core/web/index';

/** 装配按需加载的：全局助手（聊天面板和悬浮小人）、设置“高级”页签里的插件与工具 */
export type AssistantPagesForApp = {
  GlobalAssistant: UiComponent<object>;
  AssistantPlugins: UiComponent<object>;
};
