import { rows } from '../../../tests/support/table-rows.js';
// 走真实单据流程的财务测试底子（虚构数据、内存库）
import { z } from 'zod';
import { FinanceSettings } from '../server/base/settings.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceParties } from '../server/parties/parties.js';
import { FinanceClosing } from '../server/reports/closing.js';
import { FinanceEventViews } from '../server/events/event-views.js';
import { FinanceEventVouchers } from '../server/events/event-voucher.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { count as countRows, many, one, parseStoredJson } from '../../core/server/index.js';
import type { Actor } from '../../core/server/index.js';
import { maker, postDrafts, event } from './finance-fixture.js';
import { receiveLines } from '../../../tests/support/receive-fixture.js';
import { applyCorrection, previewCorrection } from '../../../tests/support/receive-fixture.js';
import { documentCorrections } from '../../flow/server/index.js';
import { operationsForFlow } from '../../operations/shared/index.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';

type FlowBase = ReturnType<(typeof import('../../../tests/support/flow-fixture.js'))['flowFixture']>;
/** 送货要的订单：编号和明细编号（送每张订单的第一行） */
type OrderRef = { id: number; lines: { id: number }[] };

/**
 * 撤销、更正那天（虚构），红字冲销（correctAll）也记这天。到货的冲回流水默认记今天，挪到这天测试才不随真实日期变，
 * 红冲日期也在撤销那个月（撤销、更正过的到货红冲日期要在那个月）
 */
const REVERSED_ON = '2026-10-28';
/** 到货单撤销或更正以后，把它的冲回流水挪到 REVERSED_ON；送货、完工的不动 */
function pinArrivalReversal(f: FlowBase, id: number) {
  if (f.flow.get(id).kind === 'arrival')
    businessChanges(f.store, maker).moveMovements({ kind: 'flow_reversal', id }, REVERSED_ON);
}

/** 走真实单据流程的底子：内存库、虚构数据，财务从 2026-10 启用，客户订单、供应商都按未税 0 税率。 */
export async function flowFinance() {
  const { flowFixture, localAdmin, clerk } = await import('../../../tests/support/flow-fixture.js');
  const { shipOnDocDate } = await import('../../../tests/support/ship-date.js');
  const { randomUUID } = await import('node:crypto');
  const f = flowFixture();
  new FinanceSettings(f.store).enable(maker, { period: '2026-10', taxpayer: 'general', version: 1, requestId: 'enable', rows: [] });
  new FinanceParties(f.store).saveTerms(maker, {
    kind: 'supplier',
    partyId: f.supplier.id,
    termDays: 0,
    taxRate: '0',
    taxMode: '未税',
    requestId: 'supplier-tax',
  });
  const events = new FinanceEvents(f.store);
  const sync = () => {
    let processed = 0;
    for (let more = true; more; ) {
      const r = events.sync(maker);
      processed += r.processed;
      more = r.remaining;
    }
    return processed;
  };
  const admin = localAdmin();
  f.stockIn('500');
  const order = f.order(100, { taxRate: 0, taxMode: '未税' });
  /** 送货：默认按带税率的订单；传别的订单（比如没写税率的）可以一张单子送几张订单 */
  const deliver = (quantity: string, orders: OrderRef[] = [order]) => {
    const d = f.draft('delivery', {
      customerId: f.customer.id,
      lines: orders.map((o) => ({ orderId: o.id, orderLineId: o.lines[0].id, stockId: f.finished.id, quantity })),
    });
    return f.confirmId(d.id, shipOnDocDate(f.flow, d.id));
  };
  const reverse = (id: number) => {
    const reversed = f.flow.reverse(id, { version: f.flow.get(id).version, reason: '虚构：发错', acknowledged: true }, clerk);
    pinArrivalReversal(f, id);
    return reversed;
  };
  const purchase = arrivalPurchase(f, clerk);
  const receive = (quantity: string, reference: string) =>
    receiveLines(
      f.store,
      purchase.id,
      { date: '2026-10-26', reference, items: [{ lineId: purchase.lines[0].id, quantity }], requestId: randomUUID() },
      clerk,
    ).arrival;
  return {
    f, events, sync, ...documentEdits(f, admin, randomUUID), deliver, reverse, receive,
    correctArrival: arrivalCorrection(f, clerk, purchase.lines[0].id, randomUUID),
    ...financeReads(f), ...financeHandling(f, randomUUID), randomUUID, admin, order,
  };
}

/** 采购单：f.raw 10000 张、1 元/张，已订货（receive 按它登记到货） */
function arrivalPurchase(f: FlowBase, who: Actor) {
  return f.ops.savePurchase(
    {
      supplierId: f.supplier.id,
      orderDate: '2026-10-01',
      status: '已订货',
      lines: [{ stockItemId: f.raw.id, name: f.raw.name, unit: '张', quantity: '10000', unitPrice: '1.0000', priceBasis: 'quantity' }],
    },
    who,
  );
}

/** 已生效单据的改法：info 只改说明、correct 更正（本机管理员）、tamperQuantity 不经程序直接改库 */
function documentEdits(f: FlowBase, admin: Actor, newId: () => string) {
  /** 已生效的单据只改说明（备注这类，modules/flow/server/correction/document-info.ts） */
  const info = (id: number, patch: Record<string, unknown>) =>
    documentCorrections.updateDocumentInfo(f.store, id, { ...patch, expectedVersion: f.flow.get(id).version }, admin);
  /** 更正一张已生效的单据（modules/flow/server/correction/correction.ts，本机管理员），返回替代单 */
  const correct = (id: number, input: Record<string, unknown>) => {
    const v = { expectedVersion: f.flow.get(id).version, reason: '虚构：数量登记错了', ...input };
    const digest = documentCorrections.planCorrection(f.store, id, v, admin).previewDigest;
    const { replacementId } = documentCorrections.correctDocument(f.store, id, { ...v, previewDigest: digest, requestId: newId() }, admin);
    pinArrivalReversal(f, id);
    return f.flow.get(replacementId);
  };
  /**
   * 不经业务服务直接改单据内容：把单据每行的数量改掉（按单价重算金额），版本号加一（tests/support/business-changes-fixture.ts 的 rewrite）。
   * 程序里改数量只能走更正（原单撤销、出替代单），这里只给“单据被直接改动，财务能发现”的防篡改测试用（finance-source-fingerprint）。
   */
  const tamperQuantity = (id: number, quantity: string) => {
    const where = 'flow_documents.document（单据 ' + id + '）';
    const stored = one(f.store.db, rows.flow_documents.pick({ document: true }), 'SELECT document FROM flow_documents WHERE id=?', id);
    if (!stored) throw new Error('测试数据：没有单据 ' + id);
    const doc = parseStoredJson(pricedLines, stored.document, where);
    const lines = doc.lines.map((l) => ({ ...l, quantity, amountExact: operationsForFlow.lineMoney(quantity, l.unitPriceExact) }));
    businessChanges(f.store, admin).rewrite(id, { ...doc, lines });
  };
  return { info, correct, tamperQuantity };
}
/** 送货单内容里 tamperQuantity 要改的：每行的单价（别的键原样写回） */
const pricedLines = z.looseObject({ lines: z.array(z.looseObject({ unitPriceExact: z.string().nullable() })) });

/** 按采购明细 lineId 更正一张到货单的数量（第 1 行），走预览再提交 */
function arrivalCorrection(f: FlowBase, who: Actor, lineId: number, newId: () => string) {
  return (arrivalId: number, quantity: string) => {
    const record = f.flow.arrivalRecords({ includeInactive: true }).find((r) => r.flowId === arrivalId);
    if (!record) throw new Error('测试数据：没有到货单 ' + arrivalId + ' 的到货记录');
    const input = { expectedVersion: record.version, reason: '虚构：点错数量', items: [{ index: 0, lineId, quantity }] };
    const preview = previewCorrection(f.store, 'flow-' + arrivalId, input, who);
    applyCorrection(f.store, 'flow-' + arrivalId, { ...input, requestId: newId(), previewDigest: preview.previewDigest }, who);
    pinArrivalReversal(f, arrivalId);
  };
}

/** 财务这边读出来看的：当前事件、事件列表里的一行、单号、事件数、结账检查、还算数的往来、“有差异”的事件数 */
function financeReads(f: FlowBase) {
  /** 某张单据当前对应的财务事件（观察记录指向的那条） */
  const current = (id: number) => event(f.store, id);
  /** 事件列表（前 200 条）里的这个事件，列表里没有就让测试失败 */
  const listed = (eventId: unknown) => {
    const row = new FinanceEventViews(f.store).list(maker, { pageSize: 200 }).rows.find((r) => r.id === Number(eventId));
    if (!row) throw new Error('测试数据：事件列表里没有事件 ' + String(eventId));
    return row;
  };
  const number = (id: number) => {
    const row = one(f.store.db, rows.flow_documents.pick({ number: true }), 'SELECT number FROM flow_documents WHERE id=?', id);
    if (!row) throw new Error('测试数据：没有单据 ' + id);
    return row.number;
  };
  const count = () => countRows(f.store.db, 'SELECT count(*) FROM fin_events');
  const closingOk = () => {
    const step = new FinanceClosing(f.store).check(maker, { period: '2026-10' }).steps.find((x) => x.key === 'events');
    if (!step) throw new Error('结账检查里没有“业务单据”这一步');
    return step.ok;
  };
  /** 某张单据（某种来源）名下还算数的往来：不是红冲记录、没被替代、凭证没作废、没被红冲过 */
  const active = (kind: string, id: number) =>
    many(
      f.store.db,
      rows.fin_obligations,
      `SELECT o.* FROM fin_obligations o JOIN fin_events e ON e.id=o.event_id
        LEFT JOIN fin_vouchers v ON v.id=o.voucher_id
        WHERE e.source_kind=? AND e.source_id=? AND o.reversal_of IS NULL AND o.tax_status<>'superseded'
        AND (o.voucher_id IS NULL OR v.status<>'void')
        AND NOT EXISTS(SELECT 1 FROM fin_obligations r WHERE r.reversal_of=o.id)`,
      kind,
      String(id),
    );
  const differences = () => countRows(f.store.db, "SELECT count(*) FROM fin_events WHERE status='difference'");
  return { current, listed, number, count, closingOk, active, differences };
}

/** 财务处理：book 给单据当前事件生成凭证（post 为真时一并记账）；correctAll 红冲重做“有差异”的事件并记账 */
function financeHandling(f: FlowBase, newId: () => string) {
  const book = (id: number, post = false) => {
    const e = event(f.store, id);
    new FinanceEventVouchers(f.store).generate(maker, e.id, { version: e.version, requestId: newId() });
    if (post) postDrafts(f.store);
    return event(f.store, id);
  };
  const correctAll = (id: number, kind = 'delivery') => {
    const differing = many(
      f.store.db,
      rows.fin_events.pick({ id: true, version: true }),
      "SELECT id,version FROM fin_events WHERE status='difference' AND source_kind=? AND source_id=? ORDER BY id",
      kind,
      String(id),
    );
    for (const row of differing)
      new FinanceEventHandling(f.store).correct(maker, row.id, {
        version: row.version,
        requestId: newId(),
        date: REVERSED_ON,
        reason: '虚构：核对后红冲重做',
      });
    postDrafts(f.store);
  };
  return { book, correctAll };
}
