import type { z } from 'zod';
import type { AiProgress, aiQueueStates } from '../../ai/shared/index.js';
import type { ApiFile, ApiJson, Empty } from '../../core/shared/index.js';
import type { MemoryView, memoryAutoSaveBody, memoryContentBody } from './assistant-memory.js';
import type { pageObserveSchema, pageResultBody } from './assistant-page.js';
import type { AssistantSpeaker } from './assistant-personas.js';
import type { InterimSaid } from './assistant-task.js';
import type {
  acknowledgedBody,
  cancelUploadBody,
  executeCardBody,
  inventoryPolicyBody,
  pluginSettingBody,
  toolSettingBody,
} from './assistant-requests.js';
import type { AssistantAttachment, AssistantStateView, JsonView, PlanCard, PluginsView, ThreadView, ToolsView } from './assistant-views.js';
import type { ReadAloudRequest, SpeechResult } from './speech.js';

/*
 * 助手的接口表（服务端 modules/assistant/server/router.ts、api-router.ts、memory-router.ts、preview-router.ts 用 route() 注册，
 * 挂在 /api/assistant 下）。表的写法见 modules/core/shared/api-table.ts。正文照服务端的 zod 规则的输入写，服务端照样先校验。
 * 不是 JSON 来回的 5 个：语音识别收录音、上传附件收原始字节（body: ApiFile），朗读回音频流、下载附件回原件（response: ApiFile），
 * 一轮回复推事件流（events）。
 */
type Acknowledged = z.input<typeof acknowledgedBody>;
/** 发一句话（或卡片确认、拒绝的结果）的正文：规则每次请求现建（服务端 chat/input.ts），这里写成 JSON 对象，服务端先校验 */
type ChatBody = { readonly [key: string]: ApiJson | undefined };
/**
 * 导出好的一份文件：单据导出的导出状态里页面要用的几项，别的键原样带着。共用-助手引不到单据导出，这几项照写；
 * 两头编译时对齐：单据导出插座写的推送数据要放得进这里，页面认它用单据导出给的 exportedFile，结构和这里对不上编译报错
 */
type ExportedFile = { exportId: string; url: string; sha256: string; filename: string; markOrdered: boolean; markShipped: boolean };
/**
 * 一轮回复边办边推的事件，只在这里定义：服务端发的时候按它查（助手服务端的 ChatEmit：对话层、page-bridge.ts 直接发，
 * 业务模块的工具经会话的 emit 发、在各自插座里写推哪几种）；页面按它认（web/chat-events.ts，page_command 由 web/assistant-page.ts 认）。
 * 失败最后推 error；最后的 result 是整份会话（response）。
 */
type ChatEvents = {
  /** 模型进度（AI 接入的 AiProgress），和这边加的几段：压缩历史、重发第几次、第几轮 */
  progress: AiProgress | { stage: 'compacting' } | { stage: 'retrying'; attempt: number } | { stage: 'model'; round: number };
  /** 排队（AI 接入的排队状态） */
  queue: { state: (typeof aiQueueStates)[number]; position: number; limit: number; attempt: number };
  /** 命令开始跑、跑完、失败：叫法由服务器给（“联网搜索：……”） */
  tool: { name: string; state: 'running' | 'completed' | 'failed'; label: string };
  /** 让页面跟着做的事：业务数据变了（刷新；module 是卡片方案动的助手模块）、下载导出好的文件、打开识别工作区或跳到某页 */
  effect:
    | { type: 'business'; module?: string; url?: string; workspaceId?: string }
    | { type: 'download'; file: ExportedFile }
    | { type: 'navigate' | 'workspace'; url: string; workspaceId?: string; taskId?: string; state?: string };
  /** 这一轮谁在说 */
  speaker: { speaker: AssistantSpeaker };
  /** 正在写的回答（整段替换，重发时先清空） */
  draft: { text: string };
  /** 跑命令之前先说的一句 */
  said: InterimSaid;
  /** 思考内容（第几轮、新收到的一段） */
  reasoning: { round: number; text: string };
  /** 让页面交一份快照回来（page.observe） */
  page_command: { commandId: string; clientId: string; threadId: string; requestId: string; observe: z.output<typeof pageObserveSchema> };
  error: { message: string };
};

/** 语音输入、朗读：录音进、音频流出（都交给 DeepSeek，密钥只在服务端） */
type SpeechApi = {
  /** 16kHz 单声道录音（原始字节）：回识别出的文字 */
  'POST /assistant/transcribe': { body: ApiFile; response: SpeechResult };
  /** 朗读一条回复：服务端按消息编号取文字，音频边合成边回（响应头 X-Audio-Sample-Rate 是采样率） */
  'POST /assistant/speak': { body: ReadAloudRequest; response: ApiFile };
};

/** 附件：上传原始字节（文件名放请求头 X-File-Name，按 encodeURIComponent 编码；X-Upload-Id 相同的重传不重复存）、看原件 */
type AttachmentApi = {
  'POST /assistant/threads/:id/attachments': {
    headers: { 'X-File-Name': string; 'X-Upload-Id': string };
    body: ApiFile;
    response: AssistantAttachment;
  };
  'POST /assistant/threads/:id/attachments/cancel-upload': { body: z.input<typeof cancelUploadBody>; response: { cancelled: boolean } };
  /** 原件：直接显示，带 ?download=1 下载 */
  'GET /assistant/attachments/:id/file': { query?: { download?: '1' }; response: ApiFile };
  'POST /assistant/attachments/:id/delete': { body: Acknowledged; response: AssistantAttachment };
};

type MemoryApi = {
  'GET /assistant/memory': { response: MemoryView };
  'POST /assistant/memory': { body: z.input<typeof memoryContentBody>; response: MemoryView };
  'POST /assistant/memory/settings': { body: z.input<typeof memoryAutoSaveBody>; response: MemoryView };
  'POST /assistant/memory/clear': { body: Empty; response: MemoryView };
  'POST /assistant/memory/:id': { body: z.input<typeof memoryContentBody>; response: MemoryView };
  'POST /assistant/memory/:id/delete': { body: Empty; response: MemoryView };
};

type PreviewApi = {
  'POST /assistant/previews/:id/inventory-policy': { body: z.input<typeof inventoryPolicyBody>; response: PlanCard };
  'POST /assistant/previews/:id/reject': { body: Empty; response: { rejected: boolean } };
  /** 执行结果是各命令自己的样子 */
  'POST /assistant/previews/:id/execute': { body: z.input<typeof executeCardBody>; response: JsonView };
};

export type AssistantApi = MemoryApi &
  PreviewApi &
  SpeechApi &
  AttachmentApi & {
    'GET /assistant': { response: AssistantStateView };
    'POST /assistant/page/results': { body: z.input<typeof pageResultBody>; response: { accepted: boolean } };
    'GET /assistant/plugins': { response: PluginsView & { canManage: boolean } };
    'POST /assistant/plugins/settings': { body: z.input<typeof pluginSettingBody>; response: PluginsView };
    'POST /assistant/tools/settings': { body: z.input<typeof toolSettingBody>; response: ToolsView };
    'POST /assistant/threads': { body: Empty; response: ThreadView };
    'GET /assistant/threads/:id': { response: ThreadView };
    'POST /assistant/threads/:id/clear': { body: Acknowledged; response: ThreadView };
    'POST /assistant/threads/:id/delete': { body: Acknowledged; response: { deleted: boolean } };
    'POST /assistant/threads/:id/cancel': { body: Empty; response: { ok: boolean } };
    'POST /assistant/threads/:id/chat': { body: ChatBody; events: ChatEvents; response: ThreadView };
  };
