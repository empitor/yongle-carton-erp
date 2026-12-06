import '../schema/prompt-locations.js';
import './operation-labels.js';
import { defaultAssistantToolsPath } from '../schema/tools.js';
import { AssistantManager, type AssistantDeps } from './manager.js';
import { assistantRouter } from './router.js';
import type { AssistantForApp } from './sockets/assistant-for-app.js';

export { AssistantManager } from './manager.js';
// 发布包验收脚本（scripts/linux/verify-package.mjs）用它核对包里的语音识别能把录音包成 WAV
export { transcribePcm } from './speech/service.js';
/** 交给装配的（插座 sockets/assistant-for-app.ts）：建助手、助手的地址、助手工具设置库的默认位置 */
export const assistantForApp: AssistantForApp<{ manager: AssistantManager; deps: AssistantDeps }> = {
  open: (deps) => new AssistantManager(deps),
  router: assistantRouter,
  toolSettingsPath: defaultAssistantToolsPath,
};
