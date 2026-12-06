// 只管：工具执行时拿到的上下文的形状。业务库、用工具的一方给的服务（S：各家在自己那边写要哪些）、回到外壳互相调用的口子；
// 流程类工具另带这一轮的会话（附件、身份核对、中止、推给页面）。
import type { Actor } from '../http/actor.js';
import type { Store } from '../storage/db.js';
import type { CardLine, ToolPlan } from './plan.js';

type Who = Actor | null | undefined;
/**
 * 读取时的现场（对话里调用时给）：这一轮的中止信号；allowedUrl：要读的网址对上了哪条放行过的网址，返回那条原样，对不上是 null；
 * question：这一轮的原话。
 */
export type ReadExtra = { signal?: AbortSignal; allowedUrl?: (url: string) => string | null; question?: string };

/**
 * 工具之间互相调用都回到外壳，走同样的分派和检查：读、生成方案、执行方案；
 * recordCard：一条记录或一张单据在卡片上怎么写（标题、每行），给了 rehearsal 就在回滚点里试一遍、接上库存怎么变。
 */
export type ToolShell = {
  read(name: string, raw: unknown, who: Who, extra?: ReadExtra): unknown;
  prepare(tool: string, raw: unknown, who: Who, binding: string, context?: { proxy?: boolean }): ToolPlan;
  commit(plan: ToolPlan, who: Who, binding: string): unknown;
  recordCard(module: string, id: number, actor: Actor, rehearsal?: () => unknown): { title: string; lines: CardLine[] };
};

/** 读、写工具拿到的：业务库、用工具的一方给的服务、外壳 */
export type ToolContext<S = unknown> = { store: Store; services: S; tools: ToolShell };

/** 会话里的一份附件（工具要的几项） */
export type ToolFile = { id: string; name: string; mime: string; size: number; sha256: string };
/**
 * 流程类工具这一轮的会话：哪个会话、哪次请求、能用的附件；open 读一份附件原件（只有一份时可以不说编号）；
 * check 核对没被停止、身份没变并返回当前身份；signal 中止；emit 推给页面；consumeModel 调一次模型记一次。
 */
export type ToolConversation = {
  threadId: string;
  requestId: string;
  files: readonly ToolFile[];
  open: (attachmentId?: string) => { meta: ToolFile; bytes: Buffer };
  check: () => Actor;
  signal: AbortSignal;
  emit: (event: string, data: unknown) => void;
  consumeModel?: () => void;
};
/** 流程类工具拿到的：上下文加这一轮的会话 */
export type InConversation<C> = C & { conversation: ToolConversation };
