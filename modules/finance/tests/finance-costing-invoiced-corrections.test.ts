// 到过票、没到票的到货撤销或更正以后红字冲销：红冲日期要在撤销那个月；更正带出的两条“有差异”只冲一次、先处理哪条都对；
// 付过款、开过票据的；单据删了的仍要先红冲发票（全部是虚构数据，只用内存库）。到票后撤销的成本见 finance-costing-cross-month-invoices.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { FlowService } from '../../flow/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceEventHandling } from '../server/events/event-handling.js';
import { FinanceNotes } from '../server/cash/notes.js';
import { FinanceCashAccounts } from '../server/cash/cash-accounts.js';
import { FinanceSettlements } from '../server/cash/settlements.js';
import { Store } from '../../core/server/index.js';
import { arrivalDoc, booked, confirmBlue, event, funds, newSettings, obligation, obligationRow, physical, subledger } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { businessChanges } from '../../../tests/support/business-changes-fixture.js';
import { handle, invoicedArrival, lastVoucher, replacedThenUndone, vouchersAfter } from './finance-costing-invoiced-fixture.js';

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
    // 替代单那条先处理（往前找到原单的应付、冲了余量），红字凭证记在它名下
    const replacement = Number(new FlowService(f.s).get(received.id).replacedBy);
    const handler = event(f.s, replacement, 'arrival').id;
    assert.deepEqual(reds, [[before.estimate_voucher_id, 4000, 'event_reversal', handler]], '两条“有差异”只冲一次');
    assert.equal(obligationRow(f.s, payable).amount_cents, 6600);
    assert.equal(event(f.s, received.id, 'arrival').status, 'corrected');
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
