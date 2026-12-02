import { join } from 'node:path';
import type { PromptApi, PromptModuleId, PromptPreset } from '../shared/index.js';
import { AppError, type registerRecordKinds } from '../../core/server/index.js';
import { PromptPresetManager } from './prompt-presets.js';
import { registerPromptStore } from '../schema/prompts.js';

type ModuleName = Parameters<typeof registerRecordKinds>[0];
type PromptModuleDefinition = PromptApi['GET /ai/prompt-modules']['response'][number] & { storageFile: string };
type Registration = { definition: PromptModuleDefinition; defaultPreset: () => PromptPreset };

export const promptModulesMount = '/ai/prompt-modules';
const modules = new Map<PromptModuleId, { owner: ModuleName } & Registration>();

function requiredModule(id: PromptModuleId) {
  const entry = modules.get(id);
  if (!entry) throw new AppError(`提示词模块“${id}”未登记。`, 500);
  return entry;
}

export const promptPresets = {
  register(owner: ModuleName, { definition, defaultPreset }: Registration): void {
    const { id, apiPath, storageFile } = definition;
    const first = modules.get(id);
    if (first) throw new AppError(`提示词模块“${id}”已由${first.owner}登记。`, 500);
    if (apiPath !== `/api${promptModulesMount}/${id}`)
      throw new AppError(`提示词模块“${id}”的设置地址和接口表不一致。`, 500);
    registerPromptStore(storageFile);
    modules.set(id, { owner, definition: Object.freeze({ ...definition }), defaultPreset });
  },
  list(): Readonly<PromptModuleDefinition>[] {
    return [...modules.values()].map(({ definition }) => definition);
  },
  definition(id: PromptModuleId): Readonly<PromptModuleDefinition> {
    return requiredModule(id).definition;
  },
  openAll(baseDirectory: string): Record<PromptModuleId, PromptPresetManager> {
    const opened: PromptPresetManager[] = [];
    const open = (id: PromptModuleId) => {
      const { definition, defaultPreset } = requiredModule(id);
      const manager = new PromptPresetManager(join(baseDirectory, definition.storageFile), defaultPreset);
      opened.push(manager);
      return manager;
    };
    try {
      return {
        'sales-order': open('sales-order'),
        'supplier-delivery': open('supplier-delivery'),
        assistant: open('assistant'),
      };
    } catch (error) {
      for (const manager of opened) manager.close();
      throw error;
    }
  },
};
