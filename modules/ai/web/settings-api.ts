// 设置页的请求：AI 设置（密钥、余额、识别并发）、提示词预设。
// AI 设置和提示词按接口表（modules/ai/shared 的 AiSettingsApi、PromptApi）给地址、正文和回答的类型；写入带这两页自己的页面凭证
// （请求头 X-ERP-AI-Token），读取不缓存、不带凭证。
import type { z } from 'zod';
import type {
  AiSettingsApi,
  PromptAction,
  PromptApi,
  PromptModuleId,
  promptSaveSchema,
  promptTargetSchema,
} from '../shared/index';
import { call } from '../../core/web/index';

const SETTINGS_FAILURE = 'ERP 请求失败';
const settings = (aiToken: string) => call<AiSettingsApi>({ aiToken, failure: SETTINGS_FAILURE });
export const readAiSettings = () => settings('')('GET /ai/settings');
/** 查余额（免费，不改配置） */
export const readAiBalance = (token: string) => settings(token)('POST /ai/settings/balance', { body: {} });
/** 保存密钥：test 为真先查一次余额确认密钥对再存（回答带余额），否则只存 */
export const saveAiKey = (
  token: string,
  test: boolean,
  body: AiSettingsApi['POST /ai/settings/key']['body'],
): Promise<AiSettingsApi['POST /ai/settings/key']['response']> =>
  test
    ? settings(token)('POST /ai/settings/key', { body })
    : settings(token)('POST /ai/settings/key/save', { body });
/** 用已存的密钥重新测试（查余额） */
export const retestAiKey = (token: string, expectedRevision: number) =>
  settings(token)('POST /ai/settings/test', { body: { expectedRevision } });
export const saveAiPreferences = (token: string, body: AiSettingsApi['POST /ai/settings/preferences']['body']) =>
  settings(token)('POST /ai/settings/preferences', { body });
export const removeAiKey = (token: string, expectedRevision: number) =>
  settings(token)('POST /ai/settings/key/delete', { body: { confirmed: true, expectedRevision } });

/** 一个模块的提示词预设（/api/ai/prompt-modules/模块） */
export const readPrompts = (module: PromptModuleId) =>
  call<PromptApi>({ aiToken: '', failure: '无法读取提示词预设' })(`GET /ai/prompt-modules/${module}`);

type PromptChange =
  | [action: 'save', token: string, body: z.input<typeof promptSaveSchema>]
  | [action: Exclude<PromptAction, 'save'>, token: string, body: z.input<typeof promptTargetSchema>];

export function changePrompts(module: PromptModuleId, ...[action, aiToken, body]: PromptChange) {
  const prompts = call<PromptApi>({ aiToken, failure: '操作失败' });
  return action === 'save'
    ? prompts(`POST /ai/prompt-modules/${module}/save`, { body })
    : prompts(`POST /ai/prompt-modules/${module}/${action}`, { body });
}
