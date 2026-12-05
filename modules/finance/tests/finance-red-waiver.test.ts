// 撤销的到货到过票、供应商不开红票：核对无误后把等红票的金额转主营业务成本（借 5401、贷 1403），
// 之后的成本计算按它冲掉库存，红票再来不重复冲（全部是虚构数据，只用内存库）。
// 到过票的到货撤销后等红票见 finance-costing-cross-month-invoices.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { FinanceRedWaiver } from '../server/events/red-waiver.js';
import { FinanceInvoiceConfirm } from '../server/cash/invoice-confirm.js';
import { event, obligationRow } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { partlyInvoicedUndone } from './finance-costing-invoiced-fixture.js';

const confirm = (waiver: FinanceRedWaiver, eventId: number, digest: string) =>
  waiver.confirm(maker, eventId, { requestId: randomUUID(), date: '2026-04-02', digest });

test('部分到票（66 元）后撤销、红票不来：预览 66 元，确认后 4 月成本计算库存归 0，66 元进主营业务成本，原应付不动；只能转一次', () => {
  const f = fixture();
  try {
    const { item, received, payable } = partlyInvoicedUndone(f);
    f.cost('2026-03');
    const waiver = new FinanceRedWaiver(f.s);
    const eventId = event(f.s, received.id, 'arrival').id;
    const plan = waiver.preview(maker, eventId);
    assert.equal(plan.amount, 6600);
    assert.equal(plan.obligationId, payable);
    assert.match(plan.description, /^红票不来转成本 .*66\.00 元转主营业务成本；进项税没有自动转出/);
    assert.throws(() => confirm(waiver, eventId, plan.digest.replace(/.$/, (c) => (c === '0' ? '1' : '0'))), {
      status: 409,
    });
    const done = confirm(waiver, eventId, plan.digest);
    assert.equal(done.amount, 6600);
    assert.throws(() => waiver.preview(maker, eventId), /已经转过主营业务成本/);
    f.postDrafts();
    f.cost('2026-04');
    assert.deepEqual([f.row('2026-04', item.id).endQty, f.row('2026-04', item.id).endCents], [0, 0]);
    assert.equal(f.gl('1403', '2026-04'), 0);
    assert.equal(f.gl('5401', '2026-04'), 6600);
    assert.equal(obligationRow(f.s, payable).amount_cents, 6600, '货款照发票付，原应付不动');
    assert.throws(() => waiver.withdraw(maker, eventId, { requestId: randomUUID() }), /已记账，不能撤回/);
  } finally {
    f.s.close();
  }
});

/** 部分到票（66 元）后撤销，3 月成本计算，4 月 2 日转成本、记账，4 月成本计算 */
function waivedInApril(f: ReturnType<typeof fixture>) {
  const undone = partlyInvoicedUndone(f);
  f.cost('2026-03');
  const waiver = new FinanceRedWaiver(f.s);
  const eventId = event(f.s, undone.received.id, 'arrival').id;
  confirm(waiver, eventId, waiver.preview(maker, eventId).digest);
  f.postDrafts();
  f.cost('2026-04');
  return undone;
}

test('接上：转成本以后整张红票才来（直接红冲原蓝票凭证、贷原材料）：库存不再冲，成本计算借原材料、贷主营业务成本转回，1403、5401 都归 0', () => {
  const f = fixture();
  try {
    const { item, blue } = waivedInApril(f);
    f.red('RED', '2026-05-06', blue.id, -6600);
    f.postDrafts();
    f.cost('2026-05');
    assert.deepEqual([f.row('2026-05', item.id).endQty, f.row('2026-05', item.id).endCents], [0, 0]);
    assert.equal(f.gl('1403', '2026-05'), 0);
    assert.equal(f.gl('5401', '2026-05'), 0);
  } finally {
    f.s.close();
  }
});

test('接上：转成本以后部分红票（33 元）才来，对方科目选主营业务成本：库存不再冲，5401 只剩 33 元', () => {
  const f = fixture();
  try {
    const { item, blue } = waivedInApril(f);
    f.red('RED', '2026-05-06', blue.id, -3300, '5401');
    f.postDrafts();
    f.cost('2026-05');
    assert.deepEqual([f.row('2026-05', item.id).endQty, f.row('2026-05', item.id).endCents], [0, 0]);
    assert.equal(f.gl('1403', '2026-05'), 0);
    assert.equal(f.gl('5401', '2026-05'), 3300);
  } finally {
    f.s.close();
  }
});

test('没记账的转成本凭证可以撤回，撤回后能重新转；没撤销的到货不能转', () => {
  const f = fixture();
  try {
    const { received } = partlyInvoicedUndone(f);
    const waiver = new FinanceRedWaiver(f.s);
    const eventId = event(f.s, received.id, 'arrival').id;
    const first = confirm(waiver, eventId, waiver.preview(maker, eventId).digest);
    assert.deepEqual(waiver.withdraw(maker, eventId, { requestId: randomUUID() }), { voucherId: first.voucherId });
    assert.equal(f.s.db.prepare('SELECT status FROM fin_vouchers WHERE id=?').get(first.voucherId)?.status, 'void');
    assert.equal(waiver.preview(maker, eventId).amount, 6600);
    const kept = f.receive(f.raw(), '2026-02-06');
    assert.throws(() => waiver.preview(maker, event(f.s, kept.received.id, 'arrival').id), /已撤销或被更正替代/);
  } finally {
    f.s.close();
  }
});

test('转成本凭证还没记账时不能确认红票（先记账或撤回）；撤回以后红票照常确认，库存和总账都归 0', () => {
  const f = fixture();
  try {
    const { item, received, blue } = partlyInvoicedUndone(f);
    f.cost('2026-03');
    const waiver = new FinanceRedWaiver(f.s);
    const eventId = event(f.s, received.id, 'arrival').id;
    confirm(waiver, eventId, waiver.preview(maker, eventId).digest);
    assert.throws(() => f.red('RED', '2026-04-06', blue.id, -6600), /先记账或撤回转成本/);
    waiver.withdraw(maker, eventId, { requestId: randomUUID() });
    const red = f.s.db.prepare("SELECT id FROM fin_invoices WHERE number='RED'").get();
    new FinanceInvoiceConfirm(f.s).confirm(maker, red?.id, { version: 1, requestId: randomUUID() });
    f.postDrafts();
    f.cost('2026-04');
    f.cost('2026-05');
    assert.deepEqual([f.row('2026-05', item.id).endQty, f.row('2026-05', item.id).endCents], [0, 0]);
    assert.equal(f.gl('1403', '2026-05'), 0);
    assert.equal(f.gl('5401', '2026-05'), 0);
  } finally {
    f.s.close();
  }
});

test('转成本日期不能早于到货撤销那个月：3 月 3 日撤销的填 2 月报错，预览给出最早能填的日期', () => {
  const f = fixture();
  try {
    const { received } = partlyInvoicedUndone(f);
    const waiver = new FinanceRedWaiver(f.s);
    const eventId = event(f.s, received.id, 'arrival').id;
    const plan = waiver.preview(maker, eventId);
    assert.equal(plan.earliestDate, '2026-03-01');
    assert.throws(
      () => waiver.confirm(maker, eventId, { requestId: randomUUID(), date: '2026-02-25', digest: plan.digest }),
      /不能早于到货撤销那个月（2026-03）/,
    );
    assert.equal(waiver.confirm(maker, eventId, { requestId: randomUUID(), date: '2026-03-10', digest: plan.digest }).amount, 6600);
  } finally {
    f.s.close();
  }
});
