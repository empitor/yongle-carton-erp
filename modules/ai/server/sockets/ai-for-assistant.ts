/**
 * 插座 aiForAssistant：AI 接入交给助手的。连 DeepSeek 出错时抛的错（认出来、换说法重抛）。
 * 对话消息、工具和用量的形状在 ai-chat.ts。实现（server/index.ts）标注这个类型；验收测试在 modules/ai/tests/sockets/。
 */
import type { AiFailureCode, ResponseFailureDetail } from '../../shared/index.js';

/**
 * 模型响应在处理阶段被判定不可用时的已接收文本。
 * text 只包含已通过“不含密钥”检查、可安全展示给用户的部分文本；它绝不进入业务写入路径，只用于避免已生成的回答被整条丢弃。
 */
export type AiResponseNote = {
  kind: 'invalid-json' | 'truncated' | 'incomplete' | 'refusal' | 'empty' | 'protocol';
  text?: string;
};
/**
 * 连 DeepSeek 出的错：code 是哪一类，message 是给人看的中文，status 是交给页面的状态码；
 * upstreamStatus 是 DeepSeek 回的状态码；invalidFileIds：对话里引用的上传文件失效了（过期、被删、不在这个账号下）。
 */
export type AiConnectionFailure = Error & {
  readonly code: AiFailureCode;
  readonly status: number;
  responseNote?: AiResponseNote;
  diagnostic?: ResponseFailureDetail;
  upstreamStatus?: number;
  invalidFileIds?: string[];
};

export type AiForAssistant = {
  /** 连 DeepSeek 出错时抛的错：instanceof 认出来；要换说法时用同一个 code、status 新建一个 */
  ConnectionError: new (code: AiFailureCode, message: string, status?: number) => AiConnectionFailure;
};
