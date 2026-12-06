/**
 * 登记提示词模块的形状（纯形状，不挂在哪个插座值上）：交给识别导入的 aiForImport、交给助手的 aiForAssistant
 * 都交出这个登记口子（prompts.register），各自登记自己的提示词模块；登记表在 recognition-modules.ts。
 */
import type { registerRecordKinds } from '../../../core/server/index.js';
import type { PromptApi, PromptPreset } from '../../shared/index.js';

/** 模块表里的模块名 */
type ModuleName = Parameters<typeof registerRecordKinds>[0];
/** 一个提示词模块：编号、名字、设置地址（/api/ai/prompt-modules/<编号>），storageFile 是提示词库目录下的文件名 */
export type PromptModuleDefinition = PromptApi['GET /ai/prompt-modules']['response'][number] & { storageFile: string };
/** 登记一个提示词模块：怎么叫、存在哪，和没改过时用的默认提示词 */
export type PromptModuleRegistration = { definition: PromptModuleDefinition; defaultPreset: () => PromptPreset };
/** 提示词模块的登记口子 */
export type PromptModuleRegistry = {
  /** 登记一个提示词模块（模块加载时登记一次）：编号重了、设置地址和接口表对不上都报错（500） */
  register: (owner: ModuleName, registration: PromptModuleRegistration) => void;
};
