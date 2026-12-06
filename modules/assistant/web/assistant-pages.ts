import AssistantPlugins from './AssistantPlugins';
import GlobalAssistant from './GlobalAssistant';
import type { AssistantPagesForApp } from './sockets/assistant-pages-for-app';

export const assistantPagesForApp: AssistantPagesForApp = { GlobalAssistant, AssistantPlugins };
