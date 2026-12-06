// 共用层交给助手的修改历史文字（确认卡片上的改前改后、新建内容、引用换名称），和服务端插座 overviewForAssistant 是两样东西。
import { historyActionName } from './history-fields.js';
import { cardChanges, cardContents, withRefsDetached } from './record-changes.js';
import { historyView } from './record-history.js';

export const overviewSharedForAssistant = {
  cardChanges,
  cardContents,
  historyActionName,
  historyView,
  withRefsDetached,
};
