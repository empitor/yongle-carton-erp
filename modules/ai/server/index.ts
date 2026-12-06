// 对外接口：别的模块只能从这里引用这个模块
import './operation-labels.js';
import { defaultPromptSettingsDirectory } from '../schema/prompts.js';
import { defaultAiSettingsPath } from '../schema/settings.js';
import { AiConnectionError } from './errors.js';
import { retryBadModelOutput } from './model-retry.js';
import { aiPageGuard } from './page-guard.js';
import type { PromptPresetManager } from './prompt-presets.js';
import { promptModuleListRouter, promptSettingsRouter } from './prompt-router.js';
import { promptPresets } from './recognition-modules.js';
import { AiSettingsManager } from './settings-manager.js';
import { aiSettingsRouter } from './settings-router.js';
import type { AiForApp } from './sockets/ai-for-app.js';
import type { AiForAssistant } from './sockets/ai-for-assistant.js';
import type { AiForImport } from './sockets/ai-for-import.js';

export type { ChatMessage, ChatPart, ChatTool, ProviderTokenUsage, ToolChatMessage } from './sockets/ai-chat.js';
export type { ToolChatResult } from './chat-tools.js';
export { defaultAiSettingsPath } from '../schema/settings.js';
export { PromptPresetManager } from './prompt-presets.js';
export { AiSettingsManager } from './settings-manager.js';
/** 给助手用的（插座 sockets/ai-for-assistant.ts）：连 DeepSeek 出错时抛的错、登记助手的提示词模块 */
export const aiForAssistant: AiForAssistant = {
  ConnectionError: AiConnectionError,
  prompts: { register: promptPresets.register },
};
/** 交给识别导入的（插座 sockets/ai-for-import.ts）：连 DeepSeek 出错时抛的错、不合格输出的重试、AI 页面的关卡、登记提示词模块 */
export const aiForImport: AiForImport = {
  ConnectionError: AiConnectionError,
  retryBadModelOutput,
  pageGuard: aiPageGuard,
  prompts: { register: promptPresets.register },
};
/** 交给装配的（插座 sockets/ai-for-app.ts）：打开 AI 设置和提示词管理器，AI 设置、提示词设置的地址 */
export const aiForApp: AiForApp<{ settings: AiSettingsManager; prompts: PromptPresetManager }> = {
  settings: {
    defaultPath: defaultAiSettingsPath,
    open: (file) => new AiSettingsManager({ file }),
    router: aiSettingsRouter,
  },
  prompts: {
    defaultDirectory: defaultPromptSettingsDirectory,
    openAll: (directory) => promptPresets.openAll(directory),
    modules: () => promptPresets.list(),
    listRouter: promptModuleListRouter,
    router: promptSettingsRouter,
  },
};
