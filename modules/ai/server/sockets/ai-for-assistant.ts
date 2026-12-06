/**
 * 插座 aiForAssistant：AI 接入交给助手的。连 DeepSeek 出错时抛的错（认出来、换说法重抛；形状在 ai-failure.ts）、
 * 登记助手的提示词模块（形状在 ai-prompt-modules.ts）、DeepSeek 接口的两个上限。对话消息、工具和用量的形状在 ai-chat.ts。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/ai/tests/sockets/。
 */
import type { AiConnectionErrorClass } from './ai-failure.js';
import type { PromptModuleRegistry } from './ai-prompt-modules.js';

export type AiForAssistant = {
  /** 连 DeepSeek 出错时抛的错：instanceof 认出来；要换说法时用同一个 code、status 新建一个 */
  ConnectionError: AiConnectionErrorClass;
  /** 登记助手的提示词模块（小甬小勒的人设） */
  prompts: PromptModuleRegistry;
  /** DeepSeek 接口的上限：朗读一次最多的计费字符（汉字算 2 个）、一个搜索词最多几个字 */
  limits: { readonly ttsBillingChars: number; readonly searchQueryChars: number };
};
