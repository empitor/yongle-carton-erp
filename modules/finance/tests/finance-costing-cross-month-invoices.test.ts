// 到过票的到货跨月撤销：只按还挂着的暂估冲回库存，到票调差和红票照常进库存；
// 撤销那个月就红冲没到票的余量暂估，到过票的留在原应付上等红票（全部是虚构数据，只用内存库）。
// 没到票的情形见 finance-costing-cross-month.test.ts；红冲日期、更正、付款和票据见 finance-costing-invoiced-corrections.test.ts；
// 撤销后不能再关联发票见 finance-invoice-reversed-arrivals.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { FinanceEvents } from '../server/events/events.js';
import { event, eventsStep, obligationRow, subledger } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { invoicedArrival, lastVoucher, partlyInvoicedUndone, taxedInvoice, vouchersAfter } from './finance-costing-invoiced-fixture.js';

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
    // 红字凭证记在处理它的那条（撤销带出的“有差异”）名下，业务单据列表据此标“红字冲销”
    const handler = event(f.s, received.id, 'arrival').id;
    assert.deepEqual(vouchersAfter(f, last), [[before.estimate_voucher_id, 4000, 'event_reversal', handler]]);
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
    // 红字凭证记在处理它的那条（撤销带出的“有差异”）名下，业务单据列表据此标“红字冲销”
    const handler = event(f.s, received.id, 'arrival').id;
    assert.deepEqual(vouchersAfter(f, last), [[before.estimate_voucher_id, 4000, 'event_reversal', handler]]);
    assert.equal(obligationRow(f.s, payable).amount_cents, 5600);
  } finally {
    f.s.close();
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
