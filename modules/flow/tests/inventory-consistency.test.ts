// 库存全库一致性核对（modules/flow/server/rules/inventory-check.ts，系统体检 system.check 用）：
// 照常办过到货、退货及撤销退货、撤销到货、更正到货、送货及撤销、待送货、取消的一套数据不报；直接改库造的六种对不上和几种读不出来的内容各自报出，
// 说法里是单号、库存品名称和数量，不带内部编号。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { movementSource } from '../../operations/shared/index.js';
import type { Store } from '../../core/server/index.js';
import {
  movementRows,
  rehangMovement,
  shiftMovementBalance,
  tamperPurchaseLineDocuments,
  tamperReceivedUnits,
} from '../../operations/tests/stock-changes-fixture.js';
import { must } from '../../../tests/support/read-result.js';
import { flowActions } from '../server/index.js';
import { inventoryConsistency } from '../server/rules/inventory-check.js';
import { clerk, flowFixture, localAdmin } from '../../../tests/support/flow-fixture.js';
import { correctionFixture, orderedPurchase } from '../../../tests/support/receive-fixture.js';

const undo = (version: number, reason: string) => ({ version, reason, acknowledged: true as const });

/** 把某种来源、某个来源编号名下的流水（给 action 只挑那一向的）改挂到 to（null 是没挂编号）：数量、结余不变 */
function rehang(store: Store, from: { kind: string; id: number; action?: string }, to: string | null) {
  for (const m of movementRows(store, { sourceKind: from.kind }))
    if (m.source_id === String(from.id) && (from.action === undefined || m.action === from.action)) rehangMovement(store, m.id, to);
}

function world() {
  const f = flowFixture(clerk);
  const p = orderedPurchase(f, clerk);
  const first = p.receive('400', '虚构送货单-甲1').arrival,
    second = p.receive('100', '虚构送货单-甲2').arrival;
  const returns = new flowActions.PurchaseReturns(f.store);
  const back = returns.create(clerk, {
    arrivalId: first.id, date: '2026-10-11', reason: '虚构质量问题', requestId: randomUUID(), lines: [{ lineIndex: 0, quantity: '50' }],
  });
  returns.reverse(localAdmin(), back.id, { version: back.version, reason: '虚构退错了' });
  f.flow.reverse(second.id, undo(f.flow.get(second.id).version, '虚构登记重了'), localAdmin());
  const fix = correctionFixture(f, clerk, '200');
  fix.correct(fix.arrivalId, [{ index: 0, quantity: '150' }]);
  const loose = f.arrive('虚构无采购-01', '30');
  const order = f.order(100);
  f.stockIn('100');
  const line = { orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '10' };
  const sent = f.confirm('delivery', { customerId: f.customer.id, lines: [line] });
  f.flow.reverse(sent.id, undo(f.flow.get(sent.id).version, '虚构发错了'), localAdmin());
  f.draft('delivery', { customerId: f.customer.id, lines: [line] });
  const dropped = f.draft('arrival', {
    supplierId: f.supplier.id, reference: '虚构送货单-取消', lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '5' }],
  });
  f.flow.cancel(dropped.id, undo(f.flow.get(dropped.id).version, '虚构不要了'), clerk);
  return { ...f, p, first, second, back, loose };
}

const nothing: string[] = [];

test('照常办过的到货、退货、撤销、更正、送货、待送货和取消：七项核对都不报', () => {
  const w = world();
  try {
    assert.deepEqual(inventoryConsistency(w.store), {
      reversedNotZero: nothing, pendingWithMovements: nothing, effectiveWithReversals: nothing, orphanMovements: nothing,
      ledgerMismatches: nothing, receivedMismatches: nothing, taskProgressMismatches: nothing, unfinished: nothing,
      unreadableDocuments: nothing,
    });
  } finally {
    w.store.close();
  }
});

test('已撤销的到货、采购退货名下流水没冲平：按单号和库存品报出净额', () => {
  const w = world();
  try {
    // 把冲回的那笔（到货撤销是出库、退货撤销是入库）改挂到不存在的来源：结余不变，只是原单名下少了冲回
    rehang(w.store, { kind: movementSource.reversal, id: w.second.id, action: 'out' }, '999999');
    rehang(w.store, { kind: movementSource.purchaseReturn, id: w.back.id, action: 'in' }, '999999');
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.reversedNotZero, [
      '到货单 ' + w.flow.get(w.second.id).number + '（已撤销）名下的流水合计应为 0，现在' + w.raw.name + ' +100 张',
      '采购退货 ' + w.back.number + '（已撤销）名下的流水合计应为 0，现在' + w.raw.name + ' -50 张',
    ]);
    assert.equal(found.effectiveWithReversals.length, 0, '挂到不存在的单据上的冲回不算已入库的单据名下有冲回');
    assert.equal(found.ledgerMismatches.length, 0);
    assert.equal(found.receivedMismatches.length, 0);
  } finally {
    w.store.close();
  }
});

test('待入库的单据记了流水：报单号、笔数和库存品；只列前几处、总数照实', () => {
  const w = world();
  try {
    w.store.db.prepare("UPDATE flow_documents SET status='draft' WHERE id=?").run(w.loose.id);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.pendingWithMovements, [
      '到货单 ' + w.loose.number + '（待入库）不该有流水，现在记了 1 笔（' + w.raw.name + '）',
    ]);
    assert.equal(found.reversedNotZero.length, 0);
  } finally {
    w.store.close();
  }
});

test('已入库的单据名下记了冲回流水：报单号、笔数和库存品', () => {
  const w = world();
  try {
    // 已撤销的到货单那笔冲回改挂到照常入库的到货单名下
    rehang(w.store, { kind: movementSource.reversal, id: w.second.id }, String(w.loose.id));
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.effectiveWithReversals, [
      '到货单 ' + w.loose.number + '（已入库）名下不该有冲回流水，现在记了 1 笔（' + w.raw.name + '）',
    ]);
    assert.equal(found.pendingWithMovements.length, 0);
  } finally {
    w.store.close();
  }
});

test('冲回流水没挂编号：只报挂错了，不算已入库的单据名下有冲回', () => {
  const w = world();
  try {
    rehang(w.store, { kind: movementSource.reversal, id: w.second.id }, null);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.effectiveWithReversals, []);
    assert.deepEqual(found.orphanMovements, [w.raw.name + '有 1 笔流水挂在已不存在的单据上（合计 -100 张）']);
  } finally {
    w.store.close();
  }
});

test('流水挂在已不存在的单据、采购退货上或没挂编号：按库存品报笔数和净额', () => {
  const w = world();
  try {
    rehang(w.store, { kind: movementSource.arrival, id: w.loose.id }, null);
    rehang(w.store, { kind: movementSource.purchaseReturn, id: w.back.id, action: 'out' }, '999999');
    assert.deepEqual(inventoryConsistency(w.store).orphanMovements, [
      w.raw.name + '有 1 笔流水挂在已不存在的单据上（合计 +30 张）',
      w.raw.name + '有 1 笔流水挂在已不存在的采购退货上（合计 -50 张）',
    ]);
  } finally {
    w.store.close();
  }
});

test('流水的前后结余和逐笔重算对不上：报库存品、对不上的笔数、按流水合计和最后一笔记的结余', () => {
  const w = world();
  try {
    shiftMovementBalance(w.store, must(movementRows(w.store, { itemId: w.finished.id }).at(-1), '成品最后一笔流水').id, 1000);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.ledgerMismatches, [
      w.finished.name + '有 1 笔流水的前后结余和逐笔重算对不上（按流水合计 100 只，最后一笔记的结余 101 只）',
    ]);
  } finally {
    w.store.close();
  }
});

test('采购明细的已到货缓存和按到货单现算的不一样：报采购单号、明细名称和两个数', () => {
  const w = world();
  try {
    assert.equal(w.p.purchase.lines.length, 1, '采购单只有一条明细，改整张单的缓存就是改这一条');
    tamperReceivedUnits(w.store, [w.p.purchase.id], 1000);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.receivedMismatches, [
      '采购单 ' + w.p.purchase.number + ' 的' + w.raw.name + '已到货记 401 张，按到货单算 400 张',
    ]);
  } finally {
    w.store.close();
  }
});

test('有到货单内容读不出来：已到货这项报“没做完”并写明是哪张到货单，别的几项照常核对', () => {
  const w = world();
  try {
    w.store.db.prepare("UPDATE flow_documents SET document=json_set(document,'$.lines[0].quantity','虚构坏数') WHERE id=?").run(w.first.id);
    shiftMovementBalance(w.store, must(movementRows(w.store, { itemId: w.finished.id }).at(-1), '成品最后一笔流水').id, 1000);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.unfinished, [
      '库存一致性核对没做完：到货单 ' + w.first.number + ' 的内容读不出来，采购已到货没有核对',
    ]);
    assert.equal(found.receivedMismatches.length, 0);
    assert.equal(found.ledgerMismatches.length, 1);
  } finally {
    w.store.close();
  }
});

test('有采购退货内容读不出来：已到货这项报“没做完”并写明是哪张退货', () => {
  const w = world();
  try {
    const kept = new flowActions.PurchaseReturns(w.store).create(clerk, {
      arrivalId: w.first.id, date: '2026-10-12', reason: '虚构破损', requestId: randomUUID(), lines: [{ lineIndex: 0, quantity: '10' }],
    });
    w.store.db.prepare("UPDATE purchase_returns SET document=json_set(document,'$.lines[0].quantity','虚构坏数') WHERE id=?").run(kept.id);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.unfinished, [
      '库存一致性核对没做完：采购退货 ' + kept.number + ' 的内容读不出来，采购已到货没有核对',
    ]);
    assert.equal(found.receivedMismatches.length, 0);
  } finally {
    w.store.close();
  }
});

test('对不上的采购明细内容读不出来：已到货这项报“没做完”和几条采购明细，不笼统说“采购明细或采购退货”', () => {
  const w = world();
  try {
    // 这张采购单只有一行明细
    assert.equal(w.p.purchase.lines.length, 1);
    tamperReceivedUnits(w.store, [w.p.purchase.id], 1000);
    tamperPurchaseLineDocuments(w.store, w.p.purchase.id, '$.name', 1);
    const found = inventoryConsistency(w.store);
    assert.deepEqual(found.unfinished, ['库存一致性核对没做完：有 1 条采购明细的内容读不出来，采购已到货没有核对']);
    assert.equal(found.receivedMismatches.length, 0);
  } finally {
    w.store.close();
  }
});
