/**
 * 插座 aiForImport：AI 接入交给识别导入的。连 DeepSeek 出错时抛的错（形状在 ai-failure.ts）、模型交回不合格的表时重试、
 * AI 页面的关卡、登记识别导入的两个提示词模块（形状在 ai-prompt-modules.ts）、连的接口地址和模型。实现（server/index.ts）标注这个类型；
 * 验收测试在 modules/ai/tests/sockets/。
 */
import type { route } from '../../../core/server/index.js';
import type { AiConnectionErrorClass } from './ai-failure.js';
import type { PromptModuleRegistry } from './ai-prompt-modules.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];
/** 挂在路由上的前置处理（收到的请求、回答、交给下一个） */
type Middleware = (...args: Parameters<Router>) => void;

export type AiForImport = {
  /** 连 DeepSeek 出错时抛的错：instanceof 认出来（回给页面的状态码、错误编号、上游状态码和诊断都在上面） */
  ConnectionError: AiConnectionErrorClass;
  /**
   * 模型交回不合格的表（没调工具、参数不是 JSON、栏目不合格）时再调一次，默认最多两次；
   * 不重试网络、限流、配额和取消，已取消（signal）的不再试
   */
  retryBadModelOutput: <T>(job: () => Promise<T>, signal?: AbortSignal, attempts?: number) => Promise<T>;
  /**
   * AI 页面的关卡（挂在路由最前面）：不缓存；拒绝跨站来的请求；写入要带页面凭证 token（请求头 X-ERP-AI-Token）。
   * page 是拒绝时说的页面叫法
   */
  pageGuard: (token: string, page: string) => Middleware;
  /** 登记识别导入的提示词模块（订单识别、送货单识别） */
  prompts: PromptModuleRegistry;
  /** 连的是哪个接口地址、哪个模型（只接 DeepSeek 官方接口，写死的）：记进识别结果和失败记录 */
  provider: { readonly endpoint: string; readonly model: string };
};
