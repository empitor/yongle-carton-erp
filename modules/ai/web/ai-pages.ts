import AiSettingsPage from './AiSettingsPage';
import PromptSettingsPage from './PromptSettingsPage';
import type { AiPagesForApp } from './sockets/ai-pages-for-app';

export const aiPagesForApp: AiPagesForApp = { AiSettingsPage, PromptSettingsPage };
