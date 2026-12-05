// 在途（modules/operations/server/ledger/repository.ts 的 onOrderUnits）：已订货、没归档的采购明细还差多少没到。
// 按库存品读时走 purchase_lines_stock_item 等值查找，不扫全部采购明细；排除归档按主键查，不把全部归档采购单的编号读出来。
import assert from 'node:assert/strict';
import { mock, test } from 'node:test';
import { businessFixture } from '../../../tests/support/flow-fixture.js';
import { receiveLines } from '../../../tests/support/receive-fixture.js';
import { planOf, readsOf } from '../../../tests/support/sql-reads.js';

test('在途只算已订货、没归档、还没到齐的那部分：部分到货算剩下的，到齐、待订货、归档的不算', () => {
  const f = businessFixture();
  try {
    const buy = (status: string, quantity: string) =>
      f.ops.savePurchase({ supplierId: f.supplier.id, orderDate: '2026-10-01', status, lines: [{ name: f.raw.name, stockItemId: f.raw.id, unit: '张', quantity, priceBasis: 'quantity' }] }, f.actor);
    buy('已订货', '50');
    const partly = buy('已订货', '50'),
      full = buy('已订货', '10'),
      archived = buy('已订货', '40');
    buy('待订货', '70');
    receiveLines(f.store, partly.id, { date: '2026-10-05', reference: '虚构部分到货', items: [{ lineId: partly.lines[0].id, quantity: '20' }] }, f.actor);
    receiveLines(f.store, full.id, { date: '2026-10-05', reference: '虚构到齐', items: [{ lineId: full.lines[0].id, quantity: '10' }] }, f.actor);
    f.store.markArchived('purchases', archived.id, 'fictional-archiver');
    const archivedReads = mock.method(f.store, 'archivedIds');
    const one = readsOf(f.store, () => f.ops.items(true, f.raw.id)[0].onOrderUnits);
    assert.equal(one.result, 80000);
    assert.equal(f.ops.items(true).find((i) => i.id === f.raw.id)?.onOrderUnits, 80000);
    assert.deepEqual(archivedReads.mock.calls.filter((c) => c.arguments[0] === 'purchases'), []);
    const onOrderSql = one.seen.filter((sql) => sql.includes('l.quantity_units-l.received_units'));
    assert.equal(onOrderSql.length, 1);
    const plan = planOf(f.store, onOrderSql[0], f.raw.id);
    assert.match(plan, /purchase_lines_stock_item \(stock_item_id=\?\)/, plan);
  } finally {
    f.store.close();
  }
});
