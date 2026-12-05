import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { parseStoredJson } from '../../../core/server/index.js';
import { financeFacts } from '../../../finance-facts/server/index.js';
import { storedTaxModes, taxRateProblem } from '../../shared/index.js';
import { TAX_RATE_RANGE_MESSAGE } from '../base/amounts.js';
import { readOrSkip } from '../base/unreadable.js';

/*
 * 财务事件存的来源单据快照（fin_events.snapshot）：同步时（events.ts）写，补财务资料、红字冲销并重做时
 * （event-handling.ts）在上面改，都经 event-columns.ts 和从它取出来的几列、明细子表 fin_event_lines 一起写；
 * 生成凭证、“改了什么”、成本计算、三单匹配读。写、读都按这里的结构核对。往来单位、单号、理论金额、缺税率按 SQL 查的时候读列，
 * 按订单、产品、采购明细查和逐行金额读 fin_event_lines，不按 JSON 路径读快照。
 */

const financeSourceDocument = z.transform((raw, ctx) => {
  const checked = financeFacts.sources.checkSnapshotDocument(raw);
  if (checked.doc) return checked.doc;
  for (const issue of checked.issues) ctx.issues.push({ ...issue, input: undefined });
  return z.NEVER;
});
export type FinanceSourceDocument = z.output<typeof financeSourceDocument>;
export type FinanceSourceLine = NonNullable<FinanceSourceDocument['lines']>[number];

/** 按单据内容算出的金额：整单和逐行的不含税、含税、税额（分），exact 是这一行的精确金额文字（amounts.ts） */
const documentMoney = z.strictObject({
  net: z.number(),
  gross: z.number(),
  tax: z.number(),
  lines: z.array(z.strictObject({ exact: z.string(), net: z.number(), gross: z.number(), tax: z.number() })),
});
/** 逐行算金额用的精确金额、含税口径和税率（空着是还缺） */
const financialLine = z.strictObject({ exact: z.string(), mode: z.string(), rate: z.string() });
/** 逐行的税率、口径从哪来：明细（line）、往来单位（party）、人补的（manual、party、no_tax）；没有是 null */
const taxSourceItem = z.strictObject({ rate: z.string().nullable(), mode: z.string().nullable() });
/** 资料待补缺的是什么：税率、数量、价格 */
const missingKinds = ['tax', 'quantity', 'price'] as const;

/**
 * 一条财务事件的快照。启用前的单据只记一个空的 {}，所以每项都可能没有。
 * 被它接手的上一条（fin_events.previous_event_id、previous_status）和同步时按单据内容算出的金额（document_cents）只存在列里。
 */
const eventSnapshot = z.strictObject({
  doc: financeSourceDocument.optional(),
  money: documentMoney.nullable().optional(),
  taxSource: z.array(taxSourceItem).optional(),
  theoretical: documentMoney.nullable().optional(),
  financialLines: z.array(financialLine).optional(),
  missing: z.array(z.enum(missingKinds)).optional(),
  warnings: z.array(z.string()).optional(),
  evidence: z.string().optional(),
});
export type EventSnapshot = z.output<typeof eventSnapshot>;
export type DocumentMoney = z.output<typeof documentMoney>;
/**
 * 补财务资料时人填的一行：精确金额、含税口径、税率（event-handling.ts 收的，也是快照里 financialLines 的样子）。
 * 税率照往来条款同一份认法（modules/finance/shared/tax-rates.ts 的 taxRateProblem）：超过 100% 和算金额时报同一句（TAX_RATE_RANGE_MESSAGE）；
 * 写法不对不带中文说明，全站的报错（userError）说成“税率：无效”。
 */
export const evidenceLine = z.strictObject({
  exact: z.string().regex(/^\d{1,24}(\.\d{1,24})?$/),
  mode: z.enum(storedTaxModes),
  rate: z
    .string()
    .trim()
    .superRefine((v, ctx) => {
      const problem = taxRateProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: problem === 'range' ? TAX_RATE_RANGE_MESSAGE : 'invalid tax rate' });
    }),
});

/** 读一条事件的快照 */
export function readSnapshot(event: { id: number; snapshot: string }): EventSnapshot {
  return parseStoredJson(eventSnapshot, event.snapshot, `fin_events.snapshot（财务事件 ${event.id}）`);
}
/** 列表逐条读事件快照：读不出来的那条记下（base/unreadable.ts）、返回 null，页面先略过它 */
export function listedSnapshot(db: DatabaseSync, event: { id: number; snapshot: string }) {
  const record = { kind: 'fin_events.snapshot', id: String(event.id), number: null, content: event.snapshot };
  return readOrSkip(db, { ...record, label: `财务事件 ${event.id} 的单据快照` }, () => readSnapshot(event));
}

/** 写进 fin_events.snapshot 的文字：先按同一份结构核对，对不上是程序写错了（服务端错误，不是用户填错） */
export function snapshotText(snapshot: EventSnapshot): string {
  const checked = eventSnapshot.safeParse(snapshot);
  if (!checked.success) throw new Error('财务事件快照和结构对不上：' + checked.error.message, { cause: checked.error });
  return JSON.stringify(snapshot);
}

/** 取单号：单据号，没有时退用对方单号，再没有用 fallback（fin_events.source_number 按它算，fallback 不进列）。 */
export function documentNumber(
  doc: { number?: string; reference?: string } | null | undefined,
  fallback: string | null = null,
): string | null {
  return doc?.number ?? doc?.reference ?? fallback;
}
