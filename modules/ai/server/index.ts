// 对外接口：别的模块只能从这里引用这个模块
import './operation-labels.js';
import { AiConnectionError } from './errors.js';
import type { AiForAssistant } from './sockets/ai-for-assistant.js';

export type { ChatMessage, ChatPart, ChatTool, ProviderTokenUsage, ToolChatMessage } from './sockets/ai-chat.js';
export type { ToolChatResult } from './chat-tools.js';
export { AiConnectionError } from './errors.js';
export { defaultAiSettingsPath } from '../schema/settings.js';
export { retryBadModelOutput } from './model-retry.js';
export { aiPageGuard } from './page-guard.js';
export { PromptPresetManager } from './prompt-presets.js';
export { defaultPromptSettingsPath } from '../schema/prompts.js';
export { promptModuleListRouter, promptSettingsRouter } from './prompt-router.js';
export { promptPresets } from './recognition-modules.js';
export { AiSettingsManager } from './settings-manager.js';
export { aiSettingsRouter } from './settings-router.js';
/** 给助手用的（插座 sockets/ai-for-assistant.ts）：连 DeepSeek 出错时抛的错 */
export const aiForAssistant: AiForAssistant = { ConnectionError: AiConnectionError };
