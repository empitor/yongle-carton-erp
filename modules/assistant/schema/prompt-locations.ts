import { promptModules } from '../../ai/shared/index.js';
import { aiForAssistant } from '../../ai/server/index.js';
import { assistantDefaultPreset } from '../server/default-prompt.js';

const definition = promptModules.find((module) => module.id === 'assistant');
if (!definition) throw new Error('助手提示词模块没有定义。');
aiForAssistant.prompts.register('助手', { definition, defaultPreset: assistantDefaultPreset });
