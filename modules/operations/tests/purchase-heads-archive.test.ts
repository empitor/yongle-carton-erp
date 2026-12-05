// 按编号读几张采购单（保存、订货单、登记到货都这样读）：归档标记只查这几张，不把全部归档采购单的编号读出来；
// 整类读照旧一次读全部归档编号（modules/operations/server/ledger/purchase-rows.ts 的 purchaseHeads）。
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { businessFixture } from '../../../tests/support/flow-fixture.js';

test('按编号读采购单：去掉、标出归档的只查这几张；整类读的归档标记不变', () => {
  const f = businessFixture();
  try {
    const buy = () =>
      f.ops.savePurchase({ supplierId: f.supplier.id, orderDate: '2026-10-01', status: '待订货', lines: [{ name: f.raw.name, stockItemId: f.raw.id, unit: '张', quantity: '5', priceBasis: 'quantity' }] }, f.actor);
    const kept = buy(),
      archived = buy();
    buy();
    f.store.markArchived('purchases', archived.id, 'fictional-archiver');
    const archivedReads = mock.method(f.store, 'archivedIds');
    const pair = [kept.id, archived.id];
    assert.deepEqual(f.ops.views.purchases(false, pair).map((p) => p.id), [kept.id]);
    assert.deepEqual(f.ops.views.purchases(true, pair).map((p) => [p.id, p.archived]), [[archived.id, true], [kept.id, false]]);
    assert.deepEqual(archivedReads.mock.calls.filter((c) => c.arguments[0] === 'purchases'), []);
    const all = f.ops.views.purchases(true);
    assert.deepEqual(all.filter((p) => p.archived).map((p) => p.id), [archived.id]);
    assert.equal(all.length, 3);
  } finally {
    f.store.close();
  }
});
