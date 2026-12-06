// 只管：工具执行时拿到的上下文的形状。业务库、用工具的一方给的服务（S：各家在自己那边写要哪些）、回到外壳互相调用的口子；
// 流程类工具另带这一轮的会话（附件、本会话的一格状态、身份核对、中止、推给页面）。
import type { z } from 'zod';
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
 * 本会话的一格状态（按名字存在会话里，这个会话以后接着用）：read 按给的结构核对后交出，没存过是 undefined；
 * write 整格换掉（先核对身份）；where 说明存在哪，写进“库里的数据不对”的报错。
 */
export type ToolSlot = {
  where: string;
  read: <S extends z.ZodType>(schema: S) => z.output<S> | undefined;
  write: (value: unknown) => void;
};
/**
 * 流程类工具这一轮的会话：哪个会话、哪次请求、用户正看着的页面地址（没有是空的）、能用的附件；
 * open 读一份附件原件（只有一份时可以不说编号）；slot 本会话的一格状态；
 * check 核对没被停止、身份没变并返回当前身份；signal 中止；emit 推给页面（E 见 ToolEmit）；consumeModel 调一次模型记一次。
 */
export type ToolConversation<E = NoEvents> = {
  threadId: string;
  requestId: string;
  page: string;
  files: readonly ToolFile[];
  open: (attachmentId?: string) => { meta: ToolFile; bytes: Buffer };
  slot: (name: string) => ToolSlot;
  check: () => Actor;
  signal: AbortSignal;
  emit: ToolEmit<E>;
  consumeModel?: () => void;
};
/**
 * 推给页面一条事件：E 是“事件名 → 数据”。全集由用工具的一方定（基础不知道有哪些），各模块在交给它的插座里写自己的工具推哪几种；
 * 用工具的一方交来的 emit 要收得下写的每一种，名字或数据对不上编译报错。没写 E 的（NoEvents）一种也推不了。
 */
export type ToolEmit<E> = (...event: { [K in keyof E]: [name: K, data: E[K]] }[keyof E]) => void;
type NoEvents = Record<never, never>;
/** 流程类工具拿到的：上下文加这一轮的会话（E：这些工具推给页面的事件） */
export type InConversation<C, E = NoEvents> = C & { conversation: ToolConversation<E> };
