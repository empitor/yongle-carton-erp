import { assistantDisplayName, useAssistantTopbarEntry } from './assistant-launcher';
import YlSpirits from './YlSpirits';
import type { AssistantWebForApp } from './sockets/assistant-web-for-app';

export const assistantWebForApp: AssistantWebForApp = {
  displayName: assistantDisplayName,
  useTopbarEntry: useAssistantTopbarEntry,
  YlSpirits,
};
