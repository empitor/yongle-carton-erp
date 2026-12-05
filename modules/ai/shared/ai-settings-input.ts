import { z } from 'zod';

/** AI 设置接口收的正文（服务端 modules/ai/server/settings-manager.ts 用同一份校验，接口表 ai-settings-api.ts 照它写） */

/** 识别同时跑几份：1 到 6，默认 3 */
export const CONCURRENCY = { min: 1, max: 6, initial: 3 } as const;
export const concurrencySchema = z.number().int().min(CONCURRENCY.min).max(CONCURRENCY.max);
const API_KEY_MAX_CHARS = 4096;
/** 每次改设置都带打开页面时的版本号，别的页面先改过就拒绝 */
const aiRevisionSchema = z.strictObject({ expectedRevision: z.number().int().nonnegative() });
/** 几个写接口的正文：只有设置页的服务端（settings-manager.ts）用，合成一个出口 */
export const aiSettingsInput = {
  aiRevisionSchema,
  aiKeySchema: aiRevisionSchema.extend({ apiKey: z.string().trim().min(1).max(API_KEY_MAX_CHARS) }),
  aiKeyDeleteSchema: aiRevisionSchema.extend({ confirmed: z.literal(true) }),
  aiPreferencesSchema: aiRevisionSchema.extend({ recognitionConcurrency: concurrencySchema }),
};
