// 对外接口：别的模块只能从这里引用这个模块
export { assistantModules, flowKindOfModule, isAssistantModule, moduleName, moduleOfRecord, recordKindOf, stockKindOf } from './assistant-modules.js';
export type { AssistantModule } from './assistant-modules.js';
// 助手附件：大小上限、种类和交给模型的方式（服务端拒收、页面选文件、建表的 CHECK 都按这一份）
export { attachmentKinds, attachmentLimitMb, attachmentLimits, attachmentSizeMessage, attachmentTransfers } from './assistant-attachments.js';
export { adminSettingsLink, assistantManagementHash, businessSettingsTab, navigationTargets, pageLink } from './assistant-navigation.js';
export { pageObserveSchema, pageSnapshotSchema } from './assistant-page.js';
export type { PageObserveOptions, PageSnapshot } from './assistant-page.js';
export { DEFAULT_SPEAKER, readSpeaker, speakerForTools, speakerNames, speakerPairName } from './assistant-personas.js';
export type { AssistantSpeaker } from './assistant-personas.js';
export type { AgentBudgetView, InterimSaid, TurnFacts, WebSource } from './assistant-task.js';
export { isWebLink } from './assistant-task.js';
export type { AssistantApi } from './assistant-api.js';
export { memoryAutoSaveBody, memoryContentBody, memoryLimits, memorySources } from './assistant-memory.js';
export type { MemoryView } from './assistant-memory.js';
export { pageResultBody } from './assistant-page.js';
export type { pageResultSchema } from './assistant-page.js';
export { acknowledgedBody, cancelUploadBody, executeCardBody, inventoryPolicyBody, pluginSettingBody, toolSettingBody } from './assistant-requests.js';
export { SPEECH_MAX_SAMPLES, SPEECH_MAX_SECONDS, SPEECH_MIN_SAMPLES, SPEECH_MIN_SECONDS, SPEECH_REQUEST_TIMEOUT_MS, SPEECH_SAMPLE_RATE, SPEECH_WAV_HEADER_BYTES } from './speech.js';
export type { ReadAloudRequest, SpeechResult } from './speech.js';
export { cardStateNames, exportFileSchema, interimSaid, jsonValue, planCardSchema, storedMessageSchema, toolParametersSchema } from './assistant-views.js';
export type { AssistantAttachment, AssistantStateView, CardStateName, JsonView, MessageView, PlanCard, PluginsView, ThreadView, ToolsView } from './assistant-views.js';
