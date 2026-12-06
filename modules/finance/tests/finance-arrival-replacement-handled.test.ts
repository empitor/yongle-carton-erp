// 部分到票的到货 A 更正成 B、B 那条先处理（已冲掉 A 的余量暂估）以后：A 那条不再转回票据、不再卡付款核销，
// B 后来被删、A 自己变“单据已删”也一样（全部是虚构数据，只用内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FlowService } from '../../flow/server/index.js';
import { FinanceEvents } from '../server/events/events.js';
import { FinanceNotes } from '../server/cash/notes.js';
import { FinanceCashAccounts } from '../server/cash/cash-accounts.js';
import { FinanceSettlements } from '../server/cash/settlements.js';
import { event, funds, obligationRow } from '../../../tests/finance/finance-fixture.js';
import { maker, fixture } from '../../../tests/finance/finance-costing-fixture.js';
import { DatabaseMaintenanceService } from '../../lifecycle/tests/lifecycle-support-fixture.js';
import { localAdministratorActor } from '../../core/server/index.js';
import { randomUUID } from 'node:crypto';
import { handle, invoicedArrival, type Costing } from './finance-costing-invoiced-fixture.js';

/** A 部分到票（66 元、对应暂估 60 元），3 月 3 日更正成 6 张的 B，先处理 B 那条（冲掉 A 没到票的 40 元余量暂估） */
function replacementHandledFirst(f: Costing) {
  const { received, payable } = invoicedArrival(f, 6600, 6000);
  f.correctArrival(received.id, '6', '2026-03-03');
  new FinanceEvents(f.s).sync(maker);
  const replacement = Number(new FlowService(f.s).get(received.id).replacedBy);
  handle(f, event(f.s, replacement, 'arrival').id, '2026-03-03');
  return { original: received.id, replacement, payable };
}

/** 本机管理员照删除窗口的做法删掉一张到货单（先预览再删，更正关系由删除规则一起清掉） */
function deleteArrival(f: Costing, id: number) {
  const admin = localAdministratorActor(maker),
    maintenance = new DatabaseMaintenanceService(f.s);
  const selection = { module: 'arrival', items: [{ id, version: new FlowService(f.s).get(id).version }] };
  const preview = maintenance.preview(selection, admin);
  maintenance.delete({ ...selection, requestId: randomUUID(), deletionDigest: preview.digest }, admin, 'fixture');
}

/** 付清 A 留下的 66 元 */
function payA(f: Costing, payable: number) {
  const bank = { kind: 'bank', name: '虚构资金账户', accountCode: '1002', lastFour: '0001', requestId: 'bank' };
  new FinanceCashAccounts(f.s).saveAccount(maker, bank);
  const pay = { obligationId: payable, version: obligationRow(f.s, payable).version, amount: 6600 };
  funds(f.s, new FinanceSettlements(f.s), { kind: 'payment', date: '2026-03-10', amount: 6600 }, [pay]);
}

test('B 那条先处理后开 50 元承兑票据付 A：A 那条“已由替代单那条处理”，不把票据核销转回预付', () => {
  const f = fixture();
  try {
    const { original, payable } = replacementHandledFirst(f);
    const note = { requestId: 'note-A', kind: 'payable', partyId: 1, number: 'N-A', bank: '虚构银行', date: '2026-03-05' };
    new FinanceNotes(f.s).add(maker, { ...note, dueDate: '2026-07-31', amount: 5000 });
    f.postDrafts();
    const paid = obligationRow(f.s, payable);
    assert.equal(handle(f, event(f.s, original, 'arrival').id, '2026-03-03').handled, '已由替代单那条处理');
    assert.deepEqual(obligationRow(f.s, payable), paid, 'A 的应付和票据核销都不动');
    assert.equal(f.gl('1123', '2026-03'), 0, '票据没转回预付');
  } finally {
    f.s.close();
  }
});

test('B 那条处理后 B 被删、A 已付清：A 那条不卡付款核销，余量已经冲过、不出凭证，到过票的留着等红票', () => {
  const f = fixture();
  try {
    const { original, replacement, payable } = replacementHandledFirst(f);
    payA(f, payable);
    deleteArrival(f, replacement);
    new FinanceEvents(f.s).sync(maker);
    const paid = obligationRow(f.s, payable);
    const { handled } = handle(f, event(f.s, original, 'arrival').id, '2026-03-03');
    assert.match(String(handled), /没到票的余量暂估是 0，不出凭证；到过票的 66\.00 元留在原应付上等供应商红票/);
    assert.deepEqual(obligationRow(f.s, payable), paid, 'A 的应付和付款核销不动');
  } finally {
    f.s.close();
  }
});

test('B 那条处理后 A 变“单据已删”、A 已付清：A 那条“已由替代单那条处理”，不卡付款核销', () => {
  const f = fixture();
  try {
    const { original, payable } = replacementHandledFirst(f);
    payA(f, payable);
    deleteArrival(f, original);
    new FinanceEvents(f.s).sync(maker);
    const deleted = event(f.s, original, 'arrival');
    assert.equal(deleted.status, 'source_deleted');
    const paid = obligationRow(f.s, payable);
    assert.equal(handle(f, deleted.id, '2026-03-03').handled, '已由替代单那条处理');
    assert.deepEqual(obligationRow(f.s, payable), paid, 'A 的应付和付款核销不动');
  } finally {
    f.s.close();
  }
});
