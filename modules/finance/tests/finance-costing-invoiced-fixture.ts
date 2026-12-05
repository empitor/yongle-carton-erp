// 到过票的到货撤销、更正这几份测试共用的搭建（虚构数据、内存库）：2 月到货到票并算好成本、读之后多出来的凭证、
// 部分到票后撤销、按日期红字冲销一条事件、更正后再撤销替代单、13% 税率的采购发票。
// 用它的见 finance-costing-cross-month-invoices.test.ts、finance-costing-invoiced-corrections.test.ts
import { randomUUID } from 'node:crypto';
import { FlowService } from '../../flow/server/index.js';
import { FinanceInvoices } from '../server/cash/invoices.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { bill, event, obligationRow } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';

export type Costing = ReturnType<typeof fixture>;

/** 2 月到货 10 张（暂估 100 元）、2 月到票（蓝票 net 元，部分到票时给对应的原暂估），2 月算好成本 */
export function invoicedArrival(f: Costing, net: number, estimate?: number) {
  const item = f.raw();
  const { received, payable } = f.receive(item, '2026-02-05');
  const blue = f.blue('BLUE', '2026-02-20', [[payable, net, estimate]]);
  f.postDrafts();
  f.cost('2026-02');
  return { item, received, blue, payable };
}

/** 现在最大的凭证编号（之后多出来的凭证用 vouchersAfter 读） */
export const lastVoucher = (f: Costing) => Number(f.s.db.prepare('SELECT coalesce(max(id),0) AS n FROM fin_vouchers').get()?.n);
/** 编号大于 after 的凭证，每张一项：[红冲的原凭证, 借方合计, 来源, 挂在哪] */
export const vouchersAfter = (f: Costing, after: number) =>
  f.s.db
    .prepare(
      `SELECT v.reversal_of AS original,sum(e.debit) AS amount,v.module_source AS source,v.module_id AS module
        FROM fin_vouchers v JOIN fin_entries e ON e.voucher_id=v.id WHERE v.id>? GROUP BY v.id ORDER BY v.id`,
    )
    .all(after)
    .map((r) => [r.original, r.amount, r.source, r.module]);

/** 部分到票（6 张 66 元，对应暂估 60 元）、3 月 3 日撤销并在同一天红字冲销，红票还没到 */
export function partlyInvoicedUndone(f: Costing) {
  const arrival = invoicedArrival(f, 6600, 6000);
  const before = obligationRow(f.s, arrival.payable);
  const last = lastVoucher(f);
  f.reverse(arrival.received, '2026-03-03');
  f.redReverse('2026-03-03');
  return { ...arrival, before, last };
}

/** 按这天红字冲销（并重做）一条事件、记账，返回处理结果（handled 是写进说明的“处理了什么”） */
export function handle(f: Costing, eventId: number, date: string) {
  const version = Number(f.s.db.prepare('SELECT version FROM fin_events WHERE id=?').get(eventId)?.version);
  const done = new FinanceEventHandling(f.s).correct(maker, eventId, { version, date, requestId: randomUUID(), reason: '虚构：红冲' });
  f.postDrafts();
  return done;
}

/** A 2 月到货（invoiced 时部分到票 66 元、对应暂估 60 元），3 月 3 日更正成 6 张的 B，B 没入账，4 月 2 日又撤销 B */
export function replacedThenUndone(f: Costing, invoiced: boolean) {
  const item = f.raw();
  const { received, payable } = f.receive(item, '2026-02-05');
  if (invoiced) f.blue('BLUE', '2026-02-20', [[payable, 6600, 6000]]);
  f.postDrafts();
  f.cost('2026-02');
  f.correctArrival(received.id, '6', '2026-03-03');
  const replacement = Number(new FlowService(f.s).get(received.id).replacedBy);
  f.reverse({ id: replacement }, '2026-04-02');
  new FinanceEvents(f.s).sync(maker);
  return { item, original: event(f.s, received.id, 'arrival').id, replacement: event(f.s, replacement, 'arrival').id };
}

/** 13% 税率的采购发票（不含税 net、税 tax 带符号），关联往来或给原蓝票，确认并记账 */
export function taxedInvoice(f: Costing, number: string, date: string, money: { net: number; tax: number }, ref: { link?: number[]; originalId?: number }) {
  const invoices = new FinanceInvoices(f.s);
  const gross = money.net + money.tax;
  const original = ref.originalId ? { originalId: ref.originalId } : {};
  const created = invoices.create(maker, bill('purchase', number, { date, ...money, rate: '13', gross, ...original }));
  const [obligationId, estimateAmount] = ref.link ?? [];
  if (ref.link) invoices.link(maker, created.id, { version: 1, requestId: 'link-' + number, links: [{ obligationId, amount: gross, estimateAmount }] });
  new FinanceInvoiceConfirm(f.s).confirm(maker, created.id, { version: ref.link ? 2 : 1, requestId: 'confirm-' + number });
  f.postDrafts();
  return created;
}
