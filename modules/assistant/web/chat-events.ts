import { z } from 'zod';
import { aiQueueStates } from '../../ai/shared/index';
import { documentsWebForAssistant } from '../../documents/web/index';
import { interimSaid, readSpeaker, type AssistantApi, type AssistantSpeaker } from '../shared/index';

/*
 * 一次回复的事件流里各种事件带的内容。形状只有接口表那一份（modules/assistant/shared/assistant-api.ts 的 ChatEvents），
 * 服务端发的时候按它编译核对；事件流读到的是 unknown，页面在这里按同一份认：下面每种的结构认出来的和 ChatEvents 里写的
 * 一模一样（exactly 编译时核对，多写、少写、写错都报），别的键不管。导出好的文件按单据导出给的结构认（documentsWebForAssistant）。
 * modules/assistant/tests/assistant-page-reads-server.test.ts 用服务端真实发的事件守着。
 * 最后的 result（整份会话）由读事件流的 readEventStream 交回；page_command 的内容由执行它的 assistant-page.ts 认。
 */
type ChatEvents = AssistantApi['POST /assistant/threads/:id/chat']['events'];
/** 页面在这里认的几种 */
type Read = Exclude<keyof ChatEvents, 'page_command'>;
type Shapes = { [K in Read]: z.ZodType<ChatEvents[K]> };

/** 各种事件的结构：认出来的和 ChatEvents 里这种事件的数据互相放得进（就是一样），对不上编译报错 */
const exactly = <T extends Shapes>(shapes: T & { [K in Read]: ChatEvents[K] extends z.output<T[K]> ? unknown : never }): Shapes =>
  shapes;

/** 说话人的代号（服务端发的已经认好了，不是中文名） */
const speakerId = z.custom<AssistantSpeaker>((v) => typeof v === 'string' && readSpeaker(v) === v);

const shapes = exactly({
  progress: z.union([
    z.object({
      stage: z.enum(['connecting', 'processing', 'thinking', 'receiving', 'validating']),
      receivedChars: z.number(),
      reasoningChars: z.number().optional(),
      elapsedMs: z.number(),
    }),
    z.object({ stage: z.literal('compacting') }),
    z.object({ stage: z.literal('retrying'), attempt: z.number() }),
    z.object({ stage: z.literal('model'), round: z.number() }),
  ]),
  queue: z.object({ state: z.enum(aiQueueStates), position: z.number(), limit: z.number(), attempt: z.number() }),
  tool: z.object({ name: z.string(), state: z.enum(['running', 'completed', 'failed']), label: z.string() }),
  effect: z.union([
    z.object({
      type: z.literal('business'),
      module: z.string().optional(),
      url: z.string().optional(),
      workspaceId: z.string().optional(),
    }),
    z.object({ type: z.literal('download'), file: documentsWebForAssistant.exportedFile }),
    z.object({
      type: z.enum(['navigate', 'workspace']),
      url: z.string(),
      workspaceId: z.string().optional(),
      taskId: z.string().optional(),
      state: z.string().optional(),
    }),
  ]),
  speaker: z.object({ speaker: speakerId }),
  draft: z.object({ text: z.string() }),
  said: interimSaid,
  reasoning: z.object({ round: z.number(), text: z.string() }),
  error: z.object({ message: z.string() }),
});

export type ChatProgress = ChatEvents['progress'];
export type ChatEffect = ChatEvents['effect'];

/** 认一条事件的内容。服务端和页面同版本发布，对不上就是出了错：说清楚、停下这次回复（读事件流的地方会重新载入核实） */
function read<K extends Read>(event: K, data: unknown): ChatEvents[K] {
  const parsed = shapes[event].safeParse(data);
  if (!parsed.success) throw new Error('助手回复里有一条消息的内容对不上，请重新载入历史核实执行结果。');
  return parsed.data;
}

export const chatEvent = {
  progress: (d: unknown) => read('progress', d),
  queue: (d: unknown) => read('queue', d),
  tool: (d: unknown) => read('tool', d),
  effect: (d: unknown) => read('effect', d),
  speaker: (d: unknown) => read('speaker', d).speaker,
  draft: (d: unknown) => read('draft', d).text,
  said: (d: unknown) => read('said', d),
  reasoning: (d: unknown) => read('reasoning', d),
  error: (d: unknown) => read('error', d).message,
};

/**
 * 认一份导出好的文件（消息里的导出文件、导出卡片执行结果里的 file，和事件流 effect 的 file 同一份结构，由单据导出给）。
 * 对不上说清楚：文件没下载，单据状态也没改。
 */
export function readExportFile(value: unknown) {
  const parsed = documentsWebForAssistant.exportedFile.safeParse(value);
  if (!parsed.success) throw new Error(exportFileMismatch);
  return parsed.data;
}
/** 导出文件的信息对不上时的说法（聊天记录里那张下载卡片也用它） */
export const exportFileMismatch = '导出文件的信息对不上，文件没有下载、单据状态没改；请到单据导出里重新导出。';
