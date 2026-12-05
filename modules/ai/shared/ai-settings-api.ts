import type { z } from 'zod';
import type { Empty } from '../../core/shared/index.js';
import type { AiBalance, AiSettingsView } from './ai-settings.js';
import type { aiSettingsInput } from './ai-settings-input.js';

/*
 * AI 设置的接口表（服务端 modules/ai/server/settings-router.ts，挂在 /api/ai/settings 下）。表的写法见 modules/core/shared/api-table.ts。
 * 写入要带这一页自己的页面凭证（请求头 X-ERP-AI-Token，凭证在读设置的回答 csrfToken 里）；回答里从来没有密钥。
 */
type Input<K extends keyof typeof aiSettingsInput> = z.input<(typeof aiSettingsInput)[K]>;

export type AiSettingsApi = {
  'GET /ai/settings': { response: AiSettingsView };
  /** 保存并测试：密钥对才存；余额不足照样存、不带 balance */
  'POST /ai/settings/key': { body: Input<'aiKeySchema'>; response: AiSettingsView & { balance?: AiBalance } };
  /** 只保存不测试 */
  'POST /ai/settings/key/save': { body: Input<'aiKeySchema'>; response: AiSettingsView };
  'POST /ai/settings/key/delete': { body: Input<'aiKeyDeleteSchema'>; response: AiSettingsView };
  /** 用已存的密钥重新测试（查余额） */
  'POST /ai/settings/test': { body: Input<'aiRevisionSchema'>; response: AiSettingsView & { balance: AiBalance } };
  /** 查余额（免费，不改配置）：服务端不看正文 */
  'POST /ai/settings/balance': { body: Empty; response: AiBalance };
  'POST /ai/settings/preferences': { body: Input<'aiPreferencesSchema'>; response: AiSettingsView };
};
