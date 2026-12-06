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
/** 模型进度的几个阶段（thinking：开了思考的对话正在收思考内容） */
const aiProgressStages = ['connecting', 'processing', 'thinking', 'receiving', 'validating'] as const;
/**
 * 模型进度的结构，类型 AiProgress 由它推出（只写这一份）：页面读事件流时按它认（识别导入的识别进度、助手回复的 progress 事件），
 * 识别导入存工作区时也按它认（modules/import/server/workspace-document.ts）。
 */
export const aiProgressSchema = z.object({
  stage: z.enum(aiProgressStages),
  receivedChars: z.number(),
  /** 已收到的思考字数（开了思考才有） */
  reasoningChars: z.number().optional(),
  elapsedMs: z.number(),
});
export type AiProgress = z.output<typeof aiProgressSchema>;
