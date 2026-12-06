// 只管：确认卡片上各种记录的写法从哪来——各业务模块插座上交的 cards（基础 toolKit 的 RecordCardKind）拼成一份目录，
// 卡片内核（card-summary.ts、card-targets.ts、card-rehearsal.ts、../card-stamp.ts、../plan-rules.ts）按 kind 找；
// 没交写法的记录按通用写法：标题写“记录 名称”，没有每行、没有摘要。
import type { toolKit } from '../../../core/server/index.js';
import { flowForAssistant } from '../../../flow/server/index.js';
import { inboxForAssistant } from '../../../inbox/server/index.js';
import { operationsForAssistant } from '../../../operations/server/index.js';
import { salesForAssistant } from '../../../sales/server/index.js';
import type { Obj } from '../plan-rules.js';
import type { ToolContext } from './context.js';

type CardKind = toolKit.RecordCardKind<ToolContext>;
export type Line = toolKit.CardLine;

/** 目录：先后就是没写模块的方案按记录认种类的先后（单据在前，采购单在订单前） */
const catalog: readonly CardKind[] = [
  ...flowForAssistant.cards,
  ...operationsForAssistant.cards,
  ...salesForAssistant.cards,
  ...inboxForAssistant.cards,
];

/** 这种记录的写法；没交的是 undefined */
export const cardKind = (module: string) => catalog.find((c) => c.kind === module);
/** 归档标记（record_lifecycle 的 entity）换成卡片用的种类：单据记成 flow_<种类>；别的原样 */
export const archivedKind = (entity: string) => catalog.find((c) => c.archivedAs === entity)?.kind ?? entity;
/** 没写模块的方案按方案里的记录认是哪种（目录里第一种认出的）；都认不出是空 */
export const kindOfRow = (row: Obj) => catalog.find((c) => c.owns?.(row))?.kind ?? '';
/** 写数量变化的那种记录（库存品） */
const quantityKind = catalog.find((c) => c.quantities);
/** 这种记录的数量变化由“库存”那几行写：它改了不另说“跟着更新”“列不出明细” */
export const countsQuantities = (module: string) => !!cardKind(module)?.quantities;
/** 数量净变化写成的几行：库存从多少变成多少 */
export const quantityLines = (ctx: ToolContext, moves: readonly { item: number; delta: number }[]): Line[] =>
  quantityKind?.quantities?.(ctx, moves) ?? [];

/** 动的是哪条：模块叫法加单号或名称，订单、采购单、单据带上客户或供应商 */
export function recordTitle(module: string, row: Obj | undefined) {
  if (!row) return '';
  const kind = cardKind(module);
  return kind ? kind.title(row) : '记录 ' + (row.name || row.number || row.id);
}
/**
 * 新建的记录还没占号：出卡片时试执行拿到的“下一个号”不占住，同一轮出的两张新建卡片会撞号，确认时也可能换号。
 * 卡片上不写单号：单据写种类、客户或供应商和每行摘要，订单、采购单写客户或供应商；单号等建出来以后由助手在回复里报。
 */
export function newTitle(ctx: ToolContext, module: string, row: Obj) {
  const fresh = cardKind(module)?.fresh;
  return fresh ? fresh(ctx, row) : recordTitle(module, row);
}
/** 连带新建时跟在标题后面的一行摘要（订货单写每行订了多少）；没有是空 */
export const briefOf = (module: string, row: Obj) => cardKind(module)?.brief?.(row) ?? '';
/** 流程类卡片写一条记录时标题下面列的每行品名数量；没有这一条或这种记录不列是空 */
export function recordLines(ctx: ToolContext, module: string, row: Obj | undefined): Line[] {
  const lines = cardKind(module)?.lines;
  return row && lines ? lines(ctx, row) : [];
}
