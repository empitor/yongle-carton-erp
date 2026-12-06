/**
 * AI 设置（AI 接入的总入口：保存 DeepSeek 密钥，对话、文件、语音、联网都从这里调）交给识别导入、助手时的形状
 * （纯形状，不挂在哪个插座值上）。装配从插座 aiForApp 的 settings.open 打开 AI 设置，按这个类型交给识别导入
 * （importForApp）和助手（assistantForApp）；两家只用这里写的成员。实现是 settings-manager.ts 的 AiSettingsManager，
 * 插座 aiForApp 的 Own 限定它对得上这里。对话的消息、选项和结果在 ai-chat.ts，出错时抛的错在 ai-failure.ts。
 */
import type { AiBalance, AiSettingsView, AiStatus, aiQueueStates } from '../../shared/index.js';
import type { ChatMessage, ChatTool, FormOptions, FormTool, ToolChatMessage, ToolChatOptions, ToolChatResult } from './ai-chat.js';
import type { AiConnectionFailure } from './ai-failure.js';

/** 排队时报给调用方的：排队、等一会儿重试、正在跑，排第几、同时最多几个、第几次 */
export type QueueState = {
  state: (typeof aiQueueStates)[number];
  position: number;
  limit: number;
  attempt: number;
};
/** 文字转语音的音色：stella 女声（默认），tide 男声 */
export type DeepSeekVoice = 'stella' | 'tide';
/**
 * 上传用途（DeepSeek 官方的 purpose）：表格、图片、纯文本用 user_data；PDF、Word 用 text_recognition（只解析文字）；
 * 要看文档里图样的（唛头）用 rich_layout_recognition。
 */
export type UploadPurpose = 'user_data' | 'text_recognition' | 'rich_layout_recognition';
/** 要上传给 DeepSeek 的一份文件 */
export type UploadInput = { name: string; data: Buffer; purpose: UploadPurpose };
/** 上传好的一份文件：对话里按 id 引用 */
export type UploadedFile = { id: string; name: string; purpose: UploadPurpose; bytes: number };
/** 对话里引用上传文件的内容块 */
export type FilePart = { type: 'file'; file_id: string };
/** 联网搜索的一条结果（外部数据，由调用方标明来源） */
export type WebSearchResult = {
  title: string;
  url: string;
  siteName: string | null;
  date: string | null;
  summary: string;
  snippet: string;
  score: number;
  authority: number;
};
/** 合成好的语音：边合成边流回 */
export type SpeechAudio = { contentType: string; sampleRate: number; body: ReadableStream<Uint8Array> };

export type AiSettings = {
  /** AI 页面的凭证：识别导入的状态里交给页面，写入请求带着它 */
  readonly csrfToken: string;
  /** 能不能用（有没有可用的密钥）和给人看的说明 */
  status(): AiStatus;
  /** 设置页看到的样子（不含密钥） */
  view(): AiSettingsView;
  /** 查 DeepSeek 账户余额 */
  balance(signal?: AbortSignal): Promise<AiBalance>;
  /** 识别和对话共用的排队：正在跑、排着、现在同时最多几个、设置里填的并发数 */
  readonly workQueue: { stats(): { active: number; waiting: number; limit: number; configured: number } };
  /** 识别“填表”：模型必须调 form 这一个工具，交回填好的表（还没校验） */
  fillForm(
    messages: ChatMessage[],
    form: FormTool,
    signal?: AbortSignal,
    options?: FormOptions & { onQueue?: (state: QueueState) => void },
  ): Promise<unknown>;
  /** 原生工具调用的对话（助手用）：断线、上游出错、空闲超时、空回复自动原样重发，onRetry 在每次重发前告诉调用方 */
  completeChatTools(
    messages: ToolChatMessage[],
    tools: ChatTool[],
    signal?: AbortSignal,
    options?: ToolChatOptions & {
      onQueue?: (state: QueueState) => void;
      onRetry?: (attempt: number, error: AiConnectionFailure) => void;
    },
  ): Promise<ToolChatResult>;
  /** 上传一份文件（expiresSeconds 是在 DeepSeek 那边留多久） */
  uploadFile(input: UploadInput, opts?: { signal?: AbortSignal; expiresSeconds?: number }): Promise<UploadedFile>;
  /** 删掉上传过的一份文件 */
  deleteFile(id: string, signal?: AbortSignal): Promise<void>;
  /** 上传这几份文件交给 job 用，job 结束（成功、失败、取消）后全部删除 */
  withUploadedFiles<T>(
    files: UploadInput[],
    job: (parts: FilePart[], uploaded: UploadedFile[]) => Promise<T>,
    opts?: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void },
  ): Promise<T>;
  /** 语音转文字：整段 WAV 进、文字出 */
  speechToText(wav: Buffer, signal?: AbortSignal): Promise<{ text: string; durationMs: number }>;
  /** 文字转语音：边合成边流回 */
  textToSpeech(
    text: string,
    opts: { signal: AbortSignal; voice?: DeepSeekVoice; format?: 'pcm' | 'wav' },
  ): Promise<SpeechAudio>;
  /** 联网搜索 */
  webSearch(input: { query: string; count: number; originalQuestion?: string }, signal?: AbortSignal): Promise<WebSearchResult[]>;
  /** 读一个网页的正文 */
  webFetch(url: string, signal?: AbortSignal): Promise<{ url: string; title: string; content: string }>;
};
