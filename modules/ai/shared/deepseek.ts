/**
 * DeepSeek 官方接口里两端都用的：思考档位、语音采样率；上传用途（冒烟脚本也按它核对）。
 * 地址、模型、默认音色和各接口的上限只有服务端用，在 server/deepseek.ts；音色在插座 server/sockets/ai-settings.ts。
 */

/**
 * 思考档位：关，或官方 reasoning_effort 里有实际区别的三档（minimal 归 low，medium、xhigh 归 high，ultra 归 max）。
 * 官方不写时默认开、high。
 */
export const DEEPSEEK_THINKING_LEVELS = ['off', 'low', 'high', 'max'] as const;
export type DeepSeekThinking = (typeof DEEPSEEK_THINKING_LEVELS)[number];
/** 文字转语音 pcm 格式：24 kHz、16 位有符号小端、单声道 */
export const DEEPSEEK_TTS_SAMPLE_RATE = 24_000;
/**
 * 上传用途：表格、图片、纯文本用 user_data；PDF、Word 用 text_recognition（只解析文字）；
 * 要看文档里图样的（唛头）用 rich_layout_recognition。
 */
export const uploadPurposes = ['user_data', 'text_recognition', 'rich_layout_recognition'] as const;
export type UploadPurpose = (typeof uploadPurposes)[number];
