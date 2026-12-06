import { z } from 'zod';
import type { AiProgress } from '../../ai/shared/index.js';

/**
 * 识别进度的结构（事件流里的 progress、排队任务里的进度）：页面读事件流时按它认，
 * 服务端存工作区时也按它认（modules/import/server/workspace-document.ts）。和类型对不上 tsc 会报。
 */
export const aiProgressSchema: z.ZodType<AiProgress> = z.object({
  stage: z.enum(['connecting', 'processing', 'thinking', 'receiving', 'validating']),
  receivedChars: z.number(),
  reasoningChars: z.number().optional(),
  elapsedMs: z.number(),
});
