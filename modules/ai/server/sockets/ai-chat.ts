/**
 * 发给 DeepSeek 的对话消息、工具和用量的形状，和一次对话的选项、回调、结果（纯形状，不挂在哪个插座值上）：
 * 识别的填表、助手的原生工具调用、识别导入记用量共用；AI 设置（ai-settings.ts 的 AiSettings）的两种对话按这里收发。
 * 发请求在 chat-tools.ts，收回答在 chat-receiver.ts，诊断在 protocol-diagnostics.ts。
 */
import type { AiProgress, DeepSeekThinking } from '../../shared/index.js';

export type ChatPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string; detail?: 'high' | 'auto' | 'low' } }
  | { type: 'file'; file_id: string };
export type ChatMessage =
  | { role: 'system' | 'assistant'; content: string }
  | { role: 'user'; content: string | ChatPart[] }
  /** 日期等用户元信息，必须紧挨在它那条 user 前面（官方“用户元信息标记”） */
  | { role: 'latest_reminder'; content: string };

/** 交给模型的一个工具：函数名只能用字母、数字、下划线、连字符，最长 128，不能重名 */
export type ChatTool = {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
/** 模型要调的一个工具：arguments 是模型生成的原文，可能不是合法 JSON，调用方先校验 */
export type RawToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
/** 回传给模型的助手消息：原样保留思考内容和工具调用 */
export type AssistantToolMessage = {
  role: 'assistant';
  content: string | null;
  reasoning_content?: string;
  tool_calls?: RawToolCall[];
};
/** 一个工具调用的结果：tool_call_id 对上那次调用 */
export type ToolResultMessage = { role: 'tool'; tool_call_id: string; content: string };
export type ToolChatMessage = ChatMessage | AssistantToolMessage | ToolResultMessage;

/** 一次请求用了多少 Token（上游没给的项是 undefined） */
export type ProviderTokenUsage = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  /** 命中上下文硬盘缓存的输入 Token（prompt_cache_hit_tokens） */
  cachedInputTokens?: number;
  reasoningTokens?: number;
};

/** 一次请求的诊断（只有白名单参数和计数，不带消息正文、文件和密钥）：stage 是哪一步，attempt 是第几次 */
export type ProviderDiagnostic = {
  stage: string;
  attempt: number;
  model: string;
  /** 请求的形状 */
  request: {
    stream: boolean;
    maxOutputTokens?: number;
    messageCount: number;
    roles: string[];
    toolCount?: number;
    toolChoice?: string;
    fileCount: number;
    thinking: boolean;
    reasoningEffort?: string;
  };
  /** 回答的形状：结束原因、有没有工具调用、命中缓存的 Token 数 */
  response?: { finishReasons?: string[]; toolCalls?: boolean; cacheHitTokens?: number };
  errorType?: string;
  at: string;
};

/** 收一次对话回答时边收边报给调用方的：用量、诊断、进度、正文和思考的增量 */
export type ChatHandlers = {
  onUsage?: (usage: ProviderTokenUsage) => void;
  onDiagnostic?: (event: ProviderDiagnostic) => void;
  onProgress?: (event: AiProgress) => void;
  /** 正文增量（已扣住可能是密钥开头的尾巴） */
  onTextDelta?: (text: string) => void;
  /** 思考内容增量（同样扣住尾巴）；只有开了思考才有 */
  onReasoningDelta?: (text: string) => void;
};

/** 原生工具调用的对话（助手用）的选项 */
export type ToolChatOptions = ChatHandlers & {
  /** 默认 'high'（官方默认）；'off' 关思考 */
  thinking?: DeepSeekThinking;
  /** 默认 auto；none 表示这次不许调工具 */
  toolChoice?: 'auto' | 'none';
  /** 不给就不传 max_tokens，用官方默认；给了夹在 1000～384K（官方上限 393216） */
  maxOutputTokens?: number;
  /** 流式回复这么久没有新内容就断开（助手对话用，见 chat-retry.ts） */
  idleTimeoutMs?: number;
  /** 第一个新内容到之前最长等多久（排队时只有保活行） */
  firstContentTimeoutMs?: number;
  /** 默认 true */
  stream?: boolean;
  userKey?: string;
  title?: boolean;
  onTitle?: (title: string) => void;
};
/** 原生工具调用的对话交回的 */
export type ToolChatResult = {
  /** 原样追加回 messages 的那条助手消息 */
  assistantMessage: AssistantToolMessage;
  /** stop：答完了；tool_calls：要调工具 */
  finishReason: 'stop' | 'tool_calls';
  content: string;
  reasoning: string;
  toolCalls: RawToolCall[];
};

/** 识别用的“表”：一个工具，参数就是要填的栏目 */
export type FormTool = ChatTool['function'];
/** 识别“填表”的选项 */
export type FormOptions = ChatHandlers & { stream?: boolean; maxOutputTokens?: number };
