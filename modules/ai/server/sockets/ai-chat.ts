/**
 * 发给 DeepSeek 的对话消息、工具和用量的形状（纯数据，不挂在哪个插座值上）：识别的填表、助手的原生工具调用、识别导入记用量共用。
 * 发请求在 chat-tools.ts，收回答在 chat-receiver.ts。
 */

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
