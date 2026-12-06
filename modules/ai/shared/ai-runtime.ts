import { z } from 'zod';

export const AI_REQUEST_TIMEOUT_MS = 600_000;
// 浏览器和本机代理给模型超时清理、JSON校验及识别结果保存保留余量。
const AI_HTTP_MARGIN_MS = 30_000;
export const AI_HTTP_TIMEOUT_MS = AI_REQUEST_TIMEOUT_MS + AI_HTTP_MARGIN_MS;
/**
 * AI 排队里一份任务的状态：排队、限流后等着重试、处理中（服务端 work-queue.ts 报出的就是这几种）。
 * 识别导入把它原样存进识别任务，程序关掉时这几种算中断。
 */
export const aiQueueStates = ['queued', 'backoff', 'running'] as const;
export type AiProgress = {
  /** thinking：开了思考的对话正在收思考内容 */
  stage: 'connecting' | 'processing' | 'thinking' | 'receiving' | 'validating';
  receivedChars: number;
  /** 已收到的思考字数（开了思考才有） */
  reasoningChars?: number;
  elapsedMs: number;
};
/**
 * 模型进度的结构：页面读事件流时按它认（识别导入的识别进度、助手回复的 progress 事件），
 * 识别导入存工作区时也按它认（modules/import/server/workspace-document.ts）。和类型对不上 tsc 会报。
 */
export const aiProgressSchema: z.ZodType<AiProgress> = z.object({
  stage: z.enum(['connecting', 'processing', 'thinking', 'receiving', 'validating']),
  receivedChars: z.number(),
  reasoningChars: z.number().optional(),
  elapsedMs: z.number(),
});
