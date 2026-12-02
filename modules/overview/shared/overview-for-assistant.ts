import { historyActionName } from './history-fields.js';
import { cardChanges, cardContents, withRefsDetached } from './record-changes.js';
import { historyView } from './record-history.js';

export const overviewForAssistant = {
  cardChanges,
  cardContents,
  historyActionName,
  historyView,
  withRefsDetached,
};
