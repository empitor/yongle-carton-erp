// 到货事件与采购单已到货缓存同步（modules/flow/server/rules/receipt-events.ts）：跨单到货、按到货单编号读取、只重算指定采购单。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { many, one } from '../../core/server/index.js';
import { arrivalPurchaseIds, receiptEvents, syncReceivedUnits } from '../server/rules/receipt-events.js';
import { rows } from '../../../tests/support/table-rows.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { archiveDoc, orderedPurchase, saveDoc, withArrivalView } from '../../../tests/support/receive-fixture.js';

function world() {
  const f = flowFixture();
  const s2 = f.ops.saveSupplier({ name: '虚构供应商乙' }, clerk);
  const p1 = orderedPurchase(f, clerk),
    p2 = orderedPurchase({ ...f, supplier: s2 }, clerk, ['500']),
    p3 = orderedPurchase(f, clerk, ['200']);
  const a1 = p1.receive('100', '虚构送货-甲1', { date: '2026-10-10' }).arrival,
    a2 = p1.receive('50', '虚构送货-甲2', { date: '2026-10-11', pending: true }).arrival,
    a3 = p2.receive('30', '虚构送货-乙1', { date: '2026-10-11' }).arrival,
    a4 = p1.receive('20', '虚构送货-甲3', { date: '2026-10-12' }).arrival,
    a5 = p2.receive('10', '虚构送货-乙2', { date: '2026-10-12', pending: true }).arrival;
  archiveDoc(f.flow, a4.id, false, clerk, f.flow.get(a4.id).version);
  f.flow.cancel(a5.id, { version: f.flow.get(a5.id).version, reason: '虚构取消', acknowledged: true }, clerk);
  return { ...f, s2, p1, p2, p3, a1, a2, a3, a4, a5 };
}

test('只重算指定采购单的已到货：跨单到货算出两张采购单，按到货单编号读事件按编号排；改坏两张的缓存，只修好指定的那张', () => {
  const w = world();
  try {
    const item = { name: w.raw.name, unit: '张' };
    const line = (p: { purchase: { lines: { id: number }[] } }, quantity: string) => ({ stockId: w.raw.id, purchaseLineId: p.purchase.lines[0].id, item, quantity });
    const cross = saveDoc(w.flow, 'arrival', { date: '2026-10-13', supplierId: w.supplier.id, reference: '虚构跨单-' + randomUUID(), lines: [line(w.p1, '10'), line(w.p3, '15')] }, clerk);
    w.confirmId(cross.id);
    assert.deepEqual(arrivalPurchaseIds(w.store, [cross.id]).sort(), [w.p1.purchase.id, w.p3.purchase.id].sort());
    assert.deepEqual(arrivalPurchaseIds(w.store, [null, undefined]), []);
    assert.deepEqual(receiptEvents(w.store, undefined, { arrivalIds: [w.a3.id, w.a1.id] }).map((e) => e.flowId), [w.a1.id, w.a3.id]);
    assert.deepEqual(receiptEvents(w.store, undefined, { arrivalIds: [] }), []);
    // 已到货缓存（千分整数，明细按 p1、p2、p3 的顺序）：p1 = 100 + 20（归档不影响已到货）+ 10，待入库的不算；p2 = 30，取消的不算；p3 = 15
    const cached = () =>
      many(w.store.db, rows.purchase_lines.pick({ received_units: true }), 'SELECT received_units FROM purchase_lines ORDER BY id').map((r) => r.received_units);
    assert.deepEqual(cached(), [130000, 30000, 15000]);
    w.store.db.prepare('UPDATE purchase_lines SET received_units=received_units+1000 WHERE purchase_id IN (?,?)').run(w.p1.purchase.id, w.p2.purchase.id);
    syncReceivedUnits(w.store, false, [w.p1.purchase.id]);
    assert.deepEqual(cached(), [130000, 31000, 15000], '只修好 p1');
    syncReceivedUnits(w.store);
    assert.deepEqual(cached(), [130000, 30000, 15000]);
  } finally {
    w.store.close();
  }
});

test('登记到货后用 syncReceivedUnits 现算的已到货缓存和登记写入的一致', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, clerk);
  try {
    const line = p.purchase.lines[0],
      batch = p.batch();
    withArrivalView(f.ops.registerArrival(
      { purchaseId: p.purchase.id },
      {
        expectedVersion: batch.version,
        requestId: randomUUID(),
        reference: '虚构送货单-核心',
        date: '2026-10-10',
        rows: [{ key: batch.rows[0].key, quantity: '400', rejectedQuantity: '50', stockedQuantity: '300' }],
      },
      clerk,
    ));
    syncReceivedUnits(f.store);
    const cached = one(f.store.db, rows.purchase_lines.pick({ received_units: true }), 'SELECT received_units FROM purchase_lines WHERE id=?', line.id);
    assert.ok(cached);
    assert.equal(cached.received_units, 400000);
  } finally {
    f.store.close();
  }
});
