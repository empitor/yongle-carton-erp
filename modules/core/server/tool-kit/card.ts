// 只管：确认卡片上一种记录怎么写的形状——记录的主人（各业务模块）按它交出读法、标题、每行、版本号这些，
// 用工具的一方的卡片内核按 kind 找到它来写卡片。内核怎么拼一张卡片、什么时候写“列不出明细”、卡片什么时候作废是用的一方的事，不在这里。
import type { Actor } from '../http/actor.js';
import type { Store } from '../storage/db.js';
import type { ToolContext } from './context.js';
import type { CardLine, ToolPlan } from './plan.js';

/** 卡片读到的一条记录（各种记录不同，按列名取） */
type Row = Record<string, unknown>;

/**
 * 一种记录在确认卡片上的写法。kind 是试执行观察、修改历史用的那个名字（单据用种类）；函数一律写成属性，按上下文逆变检查。
 * 没写的项按用的一方的通用写法（标题照 title、没有摘要、没有每行、修改历史那套比前后）。
 */
export type RecordCardKind<C = ToolContext> = {
  kind: string;
  /** 归档标记（record_lifecycle 的 entity）里这种记录记成什么；和 kind 一样的不写 */
  archivedAs?: string;
  /** 没写记录模块的方案（按单据、库存品办事的）按方案里的记录认是不是这种；用的一方按目录先后认，第一种认出的为准 */
  owns?: (row: Row) => boolean;
  /** 读一条现在的样子（卡片写标题、比前后都按它）；查不到抛 404，用的一方当成“没有这条” */
  read: (ctx: C, id: number, actor: Actor) => Row | undefined;
  /** 动的是哪条：叫法加单号或名称（订单、单据带上客户或供应商） */
  title: (row: Row) => string;
  /** 新建、还没占号时的标题（不写单号）；不给就照 title */
  fresh?: (ctx: C, row: Row) => string;
  /** 连带新建时跟在标题后面的一行摘要 */
  brief?: (row: Row) => string;
  /** 每行的品名和数量（流程类卡片写“动的是哪条”时列在标题下面） */
  lines?: (ctx: C, row: Row) => CardLine[];
  /** 作为方案的目标时，在修改历史列出的字段后面另列的几行（按改前改后和方案写） */
  detail?: (ctx: C, plan: ToolPlan, before: Row, after: Row) => CardLine[];
  /** detail 已经写清改了什么：修改历史那套列不出字段时，不另写“有改动但列不出明细” */
  describesChanges?: true;
  /** 连带改了时逐项列前后，代替修改历史那套比法 */
  changes?: (before: Row, after: Row) => CardLine[];
  /**
   * 数量净变化写成几行（试执行按数量记下的变化，item 是这种记录的编号，delta 是千分之一的单位）：写从多少变成多少。
   * 这种记录的数量变化由这几行写，它改了不另写“跟着更新”“列不出明细”
   */
  quantities?: (ctx: C, moves: readonly { item: number; delta: number }[]) => CardLine[];
  /** 这种记录的编号和版本号这几列（确认时再取一遍比，对不上卡片作废）；variant 是只要其中一类时的类别，不给是全部 */
  versions?: (store: Store, variant?: string) => unknown[];
  /** 人能改的字段（卡片上一个都不能漏）：表头的、每行明细的 */
  editable?: { top: readonly string[]; lines: readonly string[] };
};
