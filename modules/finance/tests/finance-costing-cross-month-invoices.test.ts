// 到过票的到货跨月撤销：只按还挂着的暂估冲回库存，到票调差和红票照常进库存；撤销以后不能再关联发票；
// 撤销那个月就红冲没到票的余量暂估，到过票的留在原应付上等红票（全部是虚构数据，只用内存库）。
// 没到票的情形见 finance-costing-cross-month.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FlowService } from '../../flow/server/index.js';
import { FinanceInvoices } from '../server/cash/invoices.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { FinanceInvoiceMatching } from '../server/cash/invoice-matching.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { FinanceNotes } from '../server/cash/notes.js';
import { FinanceCashAccounts } from '../server/cash/cash-accounts.js';
import { FinanceSettlements } from '../server/cash/settlements.js';
import { randomUUID } from 'node:crypto';
import { Store } from '../../core/server/index.js';
import { arrivalDoc, bill, booked, confirmBlue, event, eventsStep, funds, newSettings, obligation, obligationRow, physical, subledger } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';

type Costing = ReturnType<typeof fixture>;

/** 2 月到货 10 张（暂估 100 元）、2 月到票（蓝票 net 元，部分到票时给对应的原暂估），2 月算好成本 */
function invoicedArrival(f: Costing, net: number, estimate?: number) {
  const item = f.raw();
  const { received, payable } = f.receive(item, '2026-02-05');
  const blue = f.blue('BLUE', '2026-02-20', [[payable, net, estimate]]);
  f.postDrafts();
  f.cost('2026-02');
  return { item, received, blue, payable };
}

/** 现在最大的凭证编号（之后多出来的凭证用 vouchersAfter 读） */
const lastVoucher = (f: Costing) => Number(f.s.db.prepare('SELECT coalesce(max(id),0) AS n FROM fin_vouchers').get()?.n);
/** 编号大于 after 的凭证，每张一项：[红冲的原凭证, 借方合计, 来源, 挂在哪] */
const vouchersAfter = (f: Costing, after: number) =>
  f.s.db
    .prepare(
      `SELECT v.reversal_of AS original,sum(e.debit) AS amount,v.module_source AS source,v.module_id AS module
        FROM fin_vouchers v JOIN fin_entries e ON e.voucher_id=v.id WHERE v.id>? GROUP BY v.id ORDER BY v.id`,
    )
    .all(after)
    .map((r) => [r.original, r.amount, r.source, r.module]);

/** 部分到票（6 张 66 元，对应暂估 60 元）、3 月 3 日撤销并在同一天红字冲销，红票还没到 */
function partlyInvoicedUndone(f: Costing) {
  const arrival = invoicedArrival(f, 6600, 6000);
  const before = obligationRow(f.s, arrival.payable);
  const last = lastVoucher(f);
  f.reverse(arrival.received, '2026-03-03');
  f.redReverse('2026-03-03');
  return { ...arrival, before, last };
}

/** 按这天红字冲销（并重做）一条事件、记账，返回处理结果（handled 是写进说明的“处理了什么”） */
function handle(f: Costing, eventId: number, date: string) {
  const version = Number(f.s.db.prepare('SELECT version FROM fin_events WHERE id=?').get(eventId)?.version);
  const done = new FinanceEventHandling(f.s).correct(maker, eventId, { version, date, requestId: randomUUID(), reason: '虚构：红冲' });
  f.postDrafts();
  return done;
}

/** A 2 月到货（invoiced 时部分到票 66 元、对应暂估 60 元），3 月 3 日更正成 6 张的 B，B 没入账，4 月 2 日又撤销 B */
function replacedThenUndone(f: Costing, invoiced: boolean) {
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
function taxedInvoice(f: Costing, number: string, date: string, money: { net: number; tax: number }, ref: { link?: number[]; originalId?: number }) {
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

test('到票（蓝票 110 元）后撤销，红票、红冲在同月：冲回金额 0，红票调差冲掉 110 元，1403 为 0', () => {
  const f = fixture();
  try {
    const { item, received, blue } = invoicedArrival(f, 11000);
    f.reverse(received, '2026-03-03');
    f.red('RED', '2026-03-03', blue.id, -11000);
    f.postDrafts();
    f.redReverse('2026-03-03');
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, -11000, 0, 0, 0, 0]);
    assert.equal(f.gl('1403', '2026-03'), 0);
  } finally {
    f.s.close();
  }
});

test('整张到过票（110 元）后撤销、红票下个月才到：撤销那个月红冲通过、不出凭证；数量 0、余额 110 元留着等于 1403 和原应付；红票到了结清，主营业务成本不动', () => {
  const f = fixture();
  try {
    const { item, received, blue, payable } = invoicedArrival(f, 11000);
    const last = lastVoucher(f);
    f.reverse(received, '2026-03-03');
    f.redReverse('2026-03-03');
    assert.equal(event(f.s, received.id, 'arrival').status, 'corrected');
    assert.deepEqual(vouchersAfter(f, last), [], '没有余量暂估，不出凭证');
    assert.equal(obligationRow(f.s, payable).amount_cents, 11000, '到过票的留在原应付上等红票');
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, 0, 0, 0, 0, 11000]);
    assert.equal(f.gl('1403', '2026-03'), 11000);
    assert.deepEqual(f.details('2026-03').residuals, [], '红票没到，余额不结清');
    f.red('RED', '2026-04-02', blue.id, -11000);
    f.postDrafts();
    f.cost('2026-04');
    assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 0]);
    assert.equal(f.gl('1403', '2026-04'), 0);
    assert.equal(f.gl('5401', '2026-04'), 0);
    assert.equal(obligationRow(f.s, payable).amount_cents, 0, '红票冲平原应付');
  } finally {
    f.s.close();
  }
});

test('蓝票和撤销同在本月、红票下个月才到：本月余额 110 元留着等红票，不转主营业务成本；红票到了归 0，两个月 5401 都不动', () => {
  const f = fixture();
  try {
    const item = f.raw();
    const { received, payable } = f.receive(item, '2026-02-05');
    f.cost('2026-02');
    const blue = f.blue('BLUE', '2026-03-02', [[payable, 11000]]);
    f.postDrafts();
    f.reverse(received, '2026-03-03');
    f.redReverse('2026-03-03');
    f.cost('2026-03');
    assert.deepEqual([f.row('2026-03', item.id).endQty, f.row('2026-03', item.id).endCents], [0, 11000]);
    assert.deepEqual(f.details('2026-03').residuals, [], '到过票的部分等红票');
    assert.equal(f.gl('1403', '2026-03'), 11000);
    f.red('RED', '2026-04-02', blue.id, -11000);
    f.postDrafts();
    f.cost('2026-04');
    assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 0]);
    assert.deepEqual(f.details('2026-04').residuals, []);
    for (const period of ['2026-03', '2026-04']) assert.equal(f.gl('5401', period), 0, period);
  } finally {
    f.s.close();
  }
});

test('撤销那个月算完以后，蓝票才记账、被下个月的成本用掉：回头查撤销那个月不用重做', () => {
  const f = fixture();
  try {
    const item = f.raw();
    const { received, payable } = f.receive(item, '2026-02-05');
    f.cost('2026-02');
    f.blue('BLUE', '2026-03-01', [[payable, 11000]]);
    f.reverse(received, '2026-03-03');
    new FinanceEvents(f.s).sync(maker);
    f.costing.run(maker, { period: '2026-03', requestId: randomUUID() });
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, 0, 0, 0, 0, 10000], '蓝票还没记账，留着到过票的 100');
    f.postDrafts();
    f.cost('2026-04');
    assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 11000], '晚记账的调差进 4 月');
    assert.deepEqual(f.costing.stale(maker, '2026-03'), { stale: false, reason: null });
  } finally {
    f.s.close();
  }
});

test('部分到票（6 张 66 元）后撤销：只冲还挂着的 40 元暂估，红票冲 66 元，1403 为 0', () => {
  const f = fixture();
  try {
    const { item, received, blue } = invoicedArrival(f, 6600, 6000);
    assert.equal(f.row('2026-02', item.id).endCents, 10600, '暂估 100，到票调差 6');
    f.reverse(received, '2026-03-03');
    f.red('RED', '2026-03-03', blue.id, -6600);
    f.postDrafts();
    f.redReverse('2026-03-03');
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, -10600, 0, 0, 0, 0]);
    assert.equal(f.gl('1403', '2026-03'), 0);
  } finally {
    f.s.close();
  }
});

test('部分到票（66 元）后撤销、红票没到：撤销那个月只红冲 40 元余量暂估，原应付和 2202 留 66 元等于 1403 和成本表，结账不卡', () => {
  const f = fixture();
  try {
    const { item, received, payable, before, last } = partlyInvoicedUndone(f);
    assert.equal(event(f.s, received.id, 'arrival').status, 'corrected');
    assert.match(String(event(f.s, received.id, 'arrival').problem), /余量暂估 40\.00 元.*66\.00 元/);
    assert.deepEqual(vouchersAfter(f, last), [[before.estimate_voucher_id, 4000, 'event_reversal', before.event_id]]);
    const after = obligationRow(f.s, payable);
    assert.deepEqual([after.amount_cents, after.estimate_remaining, after.estimate_voucher_id], [6600, 0, null]);
    const audited = f.s.db
      .prepare("SELECT action FROM business_audit WHERE entity='fin_obligations' AND record_id=? ORDER BY id DESC LIMIT 1")
      .get(payable);
    assert.equal(audited?.action, 'reverse_remainder', '原应付改金额记“冲余量暂估”');
    assert.equal(subledger(f.s, 'payable'), 6600, '往来余额照样显示还欠的发票款');
    assert.equal(-f.gl('2202', '2026-03'), 6600);
    f.cost('2026-03');
    assert.deepEqual(f.costRow('2026-03', item.id), [-10000, -4000, 0, 0, 0, 6600]);
    assert.equal(f.gl('1403', '2026-03'), 6600, '1403 等于成本表期末');
    assert.equal(f.gl('5401', '2026-03'), 0);
    assert.equal(eventsStep(f.s, '2026-03').ok, true, '“业务单据”一步不再卡在撤销那个月');
  } finally {
    f.s.close();
  }
});

test('接上：4 月红票（66 元）到了，原应付、1403、4 月期末都归 0，3、4 月主营业务成本都不动', () => {
  const f = fixture();
  try {
    const { item, blue, payable } = partlyInvoicedUndone(f);
    f.cost('2026-03');
    f.red('RED', '2026-04-02', blue.id, -6600);
    f.postDrafts();
    f.cost('2026-04');
    assert.equal(obligationRow(f.s, payable).amount_cents, 0);
    assert.equal(subledger(f.s, 'payable'), 0);
    assert.equal(f.gl('1403', '2026-04'), 0);
    assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 0]);
    for (const period of ['2026-03', '2026-04']) assert.equal(f.gl('5401', period), 0, period);
  } finally {
    f.s.close();
  }
});

test('部分到票后先开 10 元折让红票再撤销：照样只冲 40 元余量暂估，原应付剩 56 元等红票', () => {
  const f = fixture();
  try {
    const { received, blue, payable } = invoicedArrival(f, 6600, 6000);
    f.red('DISCOUNT', '2026-03-02', blue.id, -1000, '1403');
    f.postDrafts();
    const before = obligationRow(f.s, payable),
      last = lastVoucher(f);
    f.reverse(received, '2026-03-03');
    f.redReverse('2026-03-03');
    assert.deepEqual(vouchersAfter(f, last), [[before.estimate_voucher_id, 4000, 'event_reversal', before.event_id]]);
    assert.equal(obligationRow(f.s, payable).amount_cents, 5600);
  } finally {
    f.s.close();
  }
});

test('3 月撤销的到货，红字冲销日期填 4 月 1 日：拒绝并提示要在 2026-03；3 月结账以后就记在 4 月', () => {
  const f = fixture();
  try {
    const { received } = f.receive(f.raw(), '2026-02-05');
    f.reverse(received, '2026-03-03');
    assert.throws(() => f.redReverse('2026-04-01'), /更正日期要在 2026-03 内/, '按窗口里那一格的叫法说');
    assert.equal(event(f.s, received.id, 'arrival').status, 'difference', '拒了就还“有差异”');
    f.s.db.prepare("INSERT INTO fin_periods(period,status) VALUES('2026-03','closed') ON CONFLICT(period) DO UPDATE SET status='closed'").run();
    f.redReverse('2026-04-01');
    assert.equal(event(f.s, received.id, 'arrival').status, 'corrected');
  } finally {
    f.s.close();
  }
});

test('部分到票后更正数量（10 张改 6 张）：余量暂估只冲一次，到过票的留在原应付上，替代单按 6 张出新暂估', () => {
  const f = fixture();
  try {
    const { item, received, payable } = invoicedArrival(f, 6600, 6000);
    const before = obligationRow(f.s, payable),
      last = lastVoucher(f);
    f.correctArrival(received.id, '6', '2026-03-03');
    f.redReverse('2026-03-03');
    const reds = vouchersAfter(f, last).filter(([original]) => original !== null);
    assert.deepEqual(reds, [[before.estimate_voucher_id, 4000, 'event_reversal', before.event_id]], '两条“有差异”只冲一次');
    assert.equal(obligationRow(f.s, payable).amount_cents, 6600);
    assert.equal(event(f.s, received.id, 'arrival').status, 'corrected');
    const replacement = Number(new FlowService(f.s).get(received.id).replacedBy);
    assert.equal(event(f.s, replacement, 'arrival').status, 'generated');
    assert.equal(obligation(f.s, replacement, 'arrival').amount_cents, 6000, '替代单按 6 张重新暂估');
    f.cost('2026-03');
    assert.deepEqual([f.row('2026-03', item.id).endQty, f.row('2026-03', item.id).endCents], [6000, 12600]);
    assert.equal(f.gl('1403', '2026-03'), 12600, '到过票的 66 元加替代单暂估 60 元');
  } finally {
    f.s.close();
  }
});

test('A 3 月更正成 B、B 没入账 4 月又撤销：B 那条冲的是 A 的应付，按 A 更正那个月；先处理哪条，3、4 月 1403 都等于成本表期末', () => {
  for (const invoiced of [true, false])
    for (const replacementFirst of [true, false]) {
      const label = (invoiced ? '部分到票' : '没到票') + (replacementFirst ? '，先处理 B' : '，先处理 A');
      const f = fixture();
      try {
        const { item, original, replacement } = replacedThenUndone(f, invoiced);
        assert.throws(() => handle(f, replacement, '2026-04-02'), /更正日期要在 2026-03 内/, label);
        for (const id of replacementFirst ? [replacement, original] : [original, replacement]) handle(f, id, '2026-03-03');
        for (const id of [original, replacement]) assert.equal(f.s.db.prepare('SELECT status FROM fin_events WHERE id=?').get(id)?.status, 'corrected', label);
        f.cost('2026-03');
        assert.deepEqual([f.gl('1403', '2026-03'), f.row('2026-03', item.id).endCents], invoiced ? [6600, 6600] : [0, 0], label);
        f.cost('2026-04');
        assert.equal(f.gl('1403', '2026-04'), f.row('2026-04', item.id).endCents, label);
      } finally {
        f.s.close();
      }
    }
});

test('部分到票的 A 更正成 R1（R1 入了账）再更正成 R2，先处理 R2 那条：R1 那条只找 R1 自己的应付，不碰 A 等红票的原应付', () => {
  for (const redFirst of [false, true]) {
    const label = redFirst ? '红票先到' : '红票没到';
    const f = fixture();
    try {
      const { received, blue, payable } = invoicedArrival(f, 6600, 6000);
      f.correctArrival(received.id, '8', '2026-03-03');
      f.redReverse('2026-03-03');
      if (redFirst) f.red('RED', '2026-03-05', blue.id, -6600);
      f.postDrafts();
      const kept = obligationRow(f.s, payable);
      const first = Number(new FlowService(f.s).get(received.id).replacedBy);
      f.correctArrival(first, '7', '2026-03-10');
      new FinanceEvents(f.s).sync(maker);
      const second = Number(new FlowService(f.s).get(first).replacedBy);
      const firstEvent = event(f.s, first, 'arrival').id;
      handle(f, event(f.s, second, 'arrival').id, '2026-03-10');
      assert.equal(handle(f, firstEvent, '2026-03-10').handled, '原单没有要冲销的往来', label);
      assert.deepEqual(obligationRow(f.s, payable), kept, label + '：A 的原应付不动');
      assert.equal(obligation(f.s, second, 'arrival').amount_cents, 7000, label + '：R2 按 7 张暂估');
    } finally {
      f.s.close();
    }
  }
});

test('部分到票的 A 更正成 B（B 没入账），处理完一条就付清 A 留下的 66 元：先处理哪条，后一条都不碰 A 的应付和付款、不卡，3 月 1403 等于成本表期末', () => {
  for (const replacementFirst of [false, true]) {
    const label = replacementFirst ? '先 B 后 A' : '先 A 后 B';
    const f = fixture();
    try {
      const { item, received, payable } = invoicedArrival(f, 6600, 6000);
      f.correctArrival(received.id, '6', '2026-03-03');
      new FinanceEvents(f.s).sync(maker);
      const replacement = Number(new FlowService(f.s).get(received.id).replacedBy);
      const pair = [event(f.s, received.id, 'arrival').id, event(f.s, replacement, 'arrival').id];
      const [first, second] = replacementFirst ? pair.reverse() : pair;
      handle(f, first, '2026-03-03');
      const bank = { kind: 'bank', name: '虚构资金账户', accountCode: '1002', lastFour: '0001', requestId: 'bank' };
      new FinanceCashAccounts(f.s).saveAccount(maker, bank);
      const pay = { obligationId: payable, version: obligationRow(f.s, payable).version, amount: 6600 };
      funds(f.s, new FinanceSettlements(f.s), { kind: 'payment', date: '2026-03-10', amount: 6600 }, [pay]);
      const paid = obligationRow(f.s, payable);
      const handled = handle(f, second, '2026-03-03').handled;
      assert.equal(handled, replacementFirst ? '已由替代单那条处理' : '原单没有要冲销的往来', label);
      assert.deepEqual(obligationRow(f.s, payable), paid, label + '：A 的应付和付款核销不动');
      assert.deepEqual([event(f.s, received.id, 'arrival').status, event(f.s, replacement, 'arrival').status], ['corrected', 'generated'], label);
      assert.equal(obligation(f.s, replacement, 'arrival').amount_cents, 6000, label + '：替代单按 6 张重新暂估');
      assert.equal(subledger(f.s, 'payable'), 6000, label + '：A 已付清，只剩替代单的暂估');
      f.cost('2026-03');
      assert.deepEqual([f.gl('1403', '2026-03'), f.row('2026-03', item.id).endCents], [12600, 12600], label);
    } finally {
      f.s.close();
    }
  }
});

test('部分到票的 A 先付了 66 元再更正：余量暂估还没冲，A、B 两条都照旧要先撤销付款核销', () => {
  const f = fixture();
  try {
    const { received, payable } = invoicedArrival(f, 6600, 6000);
    new FinanceCashAccounts(f.s).saveAccount(maker, { kind: 'bank', name: '虚构资金账户', accountCode: '1002', lastFour: '0001', requestId: 'bank' });
    const pay = { obligationId: payable, version: obligationRow(f.s, payable).version, amount: 6600 };
    funds(f.s, new FinanceSettlements(f.s), { kind: 'payment', date: '2026-02-25', amount: 6600 }, [pay]);
    f.correctArrival(received.id, '6', '2026-03-03');
    new FinanceEvents(f.s).sync(maker);
    const replacement = Number(new FlowService(f.s).get(received.id).replacedBy);
    for (const source of [replacement, received.id])
      assert.throws(() => handle(f, event(f.s, source, 'arrival').id, '2026-03-03'), /请先撤销并记账该往来单的核销/, String(source));
  } finally {
    f.s.close();
  }
});

test('部分到票、开过 50 元承兑票据付款后撤销：票据核销照旧转回预付，说明里写要到票据详情重新核销，原应付留 66 元', () => {
  const f = fixture();
  try {
    const { received, payable } = invoicedArrival(f, 6600, 6000);
    const note = { requestId: 'note-A', kind: 'payable', partyId: 1, number: 'N-A', bank: '虚构银行', date: '2026-02-25' };
    new FinanceNotes(f.s).add(maker, { ...note, dueDate: '2026-07-31', amount: 5000 });
    f.postDrafts();
    f.reverse(received, '2026-03-03');
    f.redReverse('2026-03-03');
    assert.match(String(event(f.s, received.id, 'arrival').problem), /票据核销已转回预付，到票据详情里“核销到欠款”重新核销/);
    assert.deepEqual([obligationRow(f.s, payable).amount_cents, subledger(f.s, 'payable'), f.gl('1123', '2026-03')], [6600, 6600, 5000]);
  } finally {
    f.s.close();
  }
});

test('部分到票的到货被删除：照旧要先红冲发票，不走只冲余量暂估这条', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    physical(s, 1, 'arrival', '2026-01-10', arrivalDoc('10'));
    booked(s, 1, 'arrival');
    const payable = obligation(s, 1, 'arrival').id;
    confirmBlue(s, { direction: 'purchase', number: 'BLUE', date: '2026-01-20' }, [{ obligationId: payable, amount: 6600, estimateAmount: 6000 }]);
    const before = obligationRow(s, payable);
    businessChanges(s).remove(1);
    new FinanceEvents(s).sync(maker);
    const deleted = event(s, 1, 'arrival');
    assert.equal(deleted.status, 'source_deleted');
    const input = { version: deleted.version, date: '2026-01-25', requestId: randomUUID(), reason: '虚构：删错' };
    assert.throws(() => new FinanceEventHandling(s).correct(maker, deleted.id, input), /请先处理已关联发票/);
    assert.deepEqual(obligationRow(s, payable), before, '原应付不动');
  } finally {
    s.close();
  }
});

test('13% 税率部分到票（不含税 66 元、税 8.58 元，对应暂估 60 元）后撤销：原应付、2202 留价税 74.58 元，1403 和成本表 66 元；4 月红票到了都归 0', () => {
  const f = fixture();
  try {
    const item = f.raw();
    const { received, payable } = f.receive(item, '2026-02-05');
    const blue = taxedInvoice(f, 'BLUE-13', '2026-02-20', { net: 6600, tax: 858 }, { link: [payable, 6000] });
    f.cost('2026-02');
    f.reverse(received, '2026-03-03');
    f.redReverse('2026-03-03');
    f.cost('2026-03');
    const march = f.row('2026-03', item.id);
    assert.deepEqual([obligationRow(f.s, payable).amount_cents, subledger(f.s, 'payable'), -f.gl('2202', '2026-03')], [7458, 7458, 7458]);
    assert.deepEqual([march.endQty, march.endCents, f.gl('1403', '2026-03'), f.gl('5401', '2026-03')], [0, 6600, 6600, 0]);
    taxedInvoice(f, 'RED-13', '2026-04-02', { net: -6600, tax: -858 }, { originalId: blue.id });
    f.cost('2026-04');
    const april = f.row('2026-04', item.id);
    assert.deepEqual(
      [obligationRow(f.s, payable).amount_cents, subledger(f.s, 'payable'), f.gl('2202', '2026-04'), f.gl('1403', '2026-04'), april.endCents],
      [0, 0, 0, 0, 0],
    );
    for (const period of ['2026-03', '2026-04']) assert.equal(f.gl('5401', period), 0, period);
  } finally {
    f.s.close();
  }
});

test('开票对比不列已撤销、被更正替代的到货（还没红冲的也不列），有效的照列', () => {
  const f = fixture();
  try {
    const kept = f.receive(f.raw(), '2026-02-05'),
      reversed = f.receive(f.raw(), '2026-02-06'),
      replaced = f.receive(f.raw(), '2026-02-07');
    f.reverse(reversed.received, '2026-03-03');
    f.correctArrival(replaced.received.id, '6', '2026-03-03');
    new FinanceEvents(f.s).sync(maker);
    const listed = () => new FinanceInvoiceMatching(f.s).list(maker, { kind: 'payable' }).rows.map((r) => r.id);
    assert.deepEqual(listed(), [kept.payable], '撤销、被替代的原单不列；替代单要红冲重做后才有往来');
  } finally {
    f.s.close();
  }
});

test('已撤销、被更正替代的到货名下的往来不能再关联发票：关联被拒并说出单号，撤销前关联好的待确认发票确认时说先去掉关联', () => {
  const f = fixture();
  try {
    const invoices = new FinanceInvoices(f.s);
    const reversed = f.receive(f.raw(), '2026-02-05'),
      replaced = f.receive(f.raw(), '2026-02-06');
    const early = invoices.create(maker, bill('purchase', 'EARLY', { date: '2026-02-20', gross: 10000 }));
    invoices.link(maker, early.id, { version: 1, requestId: 'link-early', links: [{ obligationId: reversed.payable, amount: 10000 }] });
    f.reverse(reversed.received, '2026-03-03');
    f.correctArrival(replaced.received.id, '6', '2026-03-03');
    f.redReverse('2026-03-03');
    for (const { received, payable } of [reversed, replaced]) {
      const late = invoices.create(maker, bill('purchase', 'LATE-' + payable, { date: '2026-03-05', gross: 10000 }));
      const link = { version: 1, requestId: 'link-late-' + payable, links: [{ obligationId: payable, amount: 10000 }] };
      assert.throws(() => invoices.link(maker, late.id, link), {
        message: '到货 ' + received.number + ' 已撤销或被更正替代，不能再关联发票。',
      });
    }
    assert.throws(() => new FinanceInvoiceConfirm(f.s).confirm(maker, early.id, { version: 2, requestId: 'confirm-early' }), {
      message: '到货 ' + reversed.received.number + ' 已撤销或被更正替代，请先在这张发票上去掉对它的关联。',
    });
  } finally {
    f.s.close();
  }
});
