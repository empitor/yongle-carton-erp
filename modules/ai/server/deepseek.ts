import { MIB } from '../../core/shared/index.js';
import type { DeepSeekVoice } from './sockets/ai-settings.js';

/**
 * 只接 DeepSeek 官方接口：地址、模型、默认音色和各接口的上限都写死在这里，界面上不能改
 * （思考档位、语音采样率两端都用，在 shared/deepseek.ts）。接口细节以 https://api-docs.deepseek.com/zh-cn/ 为准。
 */
export const DEEPSEEK_BASE_URL = 'https://api.deepseek.com';
export const DEEPSEEK_MODEL = 'deepseek-flash';
export const DEEPSEEK_DEFAULT_VOICE: DeepSeekVoice = 'stella';
/** 各接口收的文件上限，单位 MB */
const fileMegabytes = { asr: 8, image: 64, document: 100, table: 32 } as const;
export const DEEPSEEK_LIMITS = {
  asrBytes: fileMegabytes.asr * MIB,
  asrSeconds: 120,
  /** 计费字符，汉字算 2 个 */
  ttsBillingChars: 10_000,
  searchQueryChars: 128,
  searchCount: 50,
  fetchUrlChars: 8192,
  imageBytes: fileMegabytes.image * MIB,
  documentBytes: fileMegabytes.document * MIB,
  tableBytes: fileMegabytes.table * MIB,
  filesPerRequest: 20,
} as const;
