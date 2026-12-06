// 插座 operationsForDocuments：单据导出把采购单导出成订货单时读采购单、订货单、供应商，合单预览、看号占号、交付完成。
// 重写采购库存时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForDocuments as sockets } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

function world() {
  const f = flowFixture();
  const save = (orderDate: string) => f.ops.savePurchase(
    {
      supplierId: f.supplier.id, status: '待订货', orderDate,
      lines: [{ ...f.raw, stockItemId: f.raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' }],
    },
    actor,
  );
  return { f, a: save('2026-10-01'), b: save('2026-10-02') };
}

test('读法：供应商、采购单（含归档的）', () => {
  const { f, a } = world();
  const stock = sockets.stock(f.store);
  assert.deepEqual(stock.suppliers(true, f.supplier.id).map((s) => s.name), [f.supplier.name]);
  assert.deepEqual(stock.views.purchases(true, a.id).map((p) => p.id), [a.id]);
});

test('合单预览、看号不占号、占了就换下一个、同一家供应商', () => {
  const { f, a, b } = world();
  const batches = sockets.batches(f.store);
  assert.equal(batches.batchIdOf(a.id), null);
  batches.requireOneSupplier([{ supplierId: 1 }, { supplierId: 1 }]);
  assert.throws(() => batches.requireOneSupplier([{ supplierId: 1 }, { supplierId: 2 }]), /同一家供应商/);
  assert.deepEqual(batches.draft([a.id, b.id], actor).purchases.map((p) => p.id), [a.id, b.id]);
  const number = batches.nextNumber('2026-10-05');
  assert.equal(batches.nextNumber('2026-10-05'), number, '只看不占');
  batches.reserveNumber(number);
  assert.notEqual(batches.nextNumber('2026-10-05'), number);
});

test('交付完成：采购单版本对不上就拒绝，采购单还是待订货（成功的一路要真的导出记录，见单据导出的测试）', () => {
  const { f, a } = world();
  const batches = sockets.batches(f.store);
  assert.throws(
    () => batches.completeExport({ members: [{ id: a.id, version: a.version + 1 }], exportId: '虚构导出' }, actor),
    /采购单已变化/,
  );
  assert.equal(sockets.stock(f.store).views.purchases(true, a.id)[0].businessStatus, '待订货');
  assert.equal(batches.batchIdOf(a.id), null);
});

test('已在订货单里的采购单：所在订货单、成员、详情和单号', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  const batches = sockets.batches(f.store);
  const id = must(batches.batchIdOf(p.purchase.id), '订货单');
  assert.deepEqual(batches.memberIds(id), [p.purchase.id]);
  const batch = sockets.stock(f.store).views.batch(id);
  assert.deepEqual(batch.purchases.map((x) => x.id), [p.purchase.id]);
  assert.deepEqual([...sockets.batchNumbers(f.store, [id])], [[id, batch.number]]);
  assert.equal(sockets.batchNumbers(f.store, []).size, 0);
});

test('订货单来源导出：单据导出启动时已登记过（测试运行器和正式入口一样先装上单据导出），再登记报 500、不覆盖', () => {
  const hook = () => assert.fail('重复登记覆盖了原登记');
  assert.throws(
    () => sockets.registerBatchExports({ link: hook, remove: hook }),
    (error: unknown) => error instanceof Error && 'status' in error && error.status === 500 &&
      error.message === '单据导出模块已登记订货批次的来源导出。',
  );
});

test('订货单的行和默认到货安排：明细带上采购单号，日期一样才写；导出窗口的安排换成千分整数', () => {
  const f = flowFixture();
  const p = orderedPurchase(f, actor, ['1000']);
  const purchase = sockets.stock(f.store).views.purchases(true, p.purchase.id)[0];
  const lines = sockets.purchaseLinesOf([purchase]);
  assert.deepEqual(lines.map((l) => [l.purchaseId, l.purchaseNumber, l.quantityUnits]), [[purchase.id, purchase.number, 1_000_000]]);
  assert.deepEqual(sockets.defaultSchedule(lines, () => '2026-11-05').map((s) => [s.quantityUnits, s.dueDate]), [[1_000_000, '2026-11-05']]);
  assert.deepEqual(sockets.defaultSchedule(lines, () => null), []);
  assert.deepEqual(sockets.toScheduleEntries([{ rowKey: 'k', quantity: '1.5', dueDate: null }]), [{ rowKey: 'k', quantityUnits: 1500, dueDate: null }]);
});
