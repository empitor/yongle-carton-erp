// 采购明细按行区分订单：删除订单后的连带、合并导出订货单和到货入库（订单、关联记录两头看见见 modules/overview/tests/related-purchase-links.test.ts）。
import { sales } from '../../modules/sales/server/index.js';
import { trackedOrder } from '../../modules/sales/tests/sales-support-fixture.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { OrderBatchService } from '../../modules/operations/server/index.js';
import { DatabaseMaintenanceService } from '../../modules/lifecycle/tests/lifecycle-support-fixture.js';
// 删订单要识别导入配合（给导入记录打标记），加载时登记
import '../../modules/import/server/index.js';
import { actor, superActor } from '../support/actor-fixture.js';
import { purchaseLinksFixture } from '../support/purchase-links-fixture.js';

test('不在本机的超级管理员模式删订单：采购明细按行的关联解除并列进影响清单，采购单和明细留着、版本加一', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  const service = new DatabaseMaintenanceService(f.store),
    who = superActor(),
    before = f.ops.views.purchases(true, f.purchase.id)[0],
    selection = { module: 'orders', items: [{ id: f.a.id, version: f.a.version }] },
    plan = service.preview(selection, who);
  assert.ok(
    plan.impact.some((r) => r.table === 'purchase_lines' && r.action === 'detach' && r.fields?.includes('customer_order_id') === true),
    '影响清单列出解除关联的采购明细',
  );
  service.delete({ ...selection, requestId: randomUUID(), deletionDigest: plan.digest }, who, 'session');
  assert.equal(sales.records(f.store).order(f.a.id, true), undefined, '订单删了');
  const after = f.ops.views.purchases(true, f.purchase.id)[0];
  assert.deepEqual(after.lines.map((l) => l.customerOrderId), [null, f.b.id]);
  assert.deepEqual(after.lines.map((l) => l.quantity), before.lines.map((l) => l.quantity), '采购明细留着');
  assert.ok(after.version > before.version, '采购单版本加一，删除前打开的编辑窗保存时提示刷新');
  assert.deepEqual(f.store.db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('合并导出订货单时同种纸板合成一行；到货入库流水记在每行自己的订单上', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  const current = f.ops.views.purchases(true, f.purchase.id)[0];
  f.ops.savePurchase({ ...current, status: '已订货' }, actor, f.purchase.id);
  const batches = new OrderBatchService(f.store);
  const batchId = batches.batchIdOf(f.purchase.id) ?? assert.fail('改成已订货后应该有订货单');
  const batch = batches.view(batchId);
  assert.equal(batch.rows.length, 1, '系统里按订单分两行，订货单上合成一行');
  assert.equal(batch.rows[0].orderedUnits, 500_000);
  f.ops.registerArrival(
    { batchId },
    {
      expectedVersion: batch.version,
      requestId: randomUUID(),
      date: '2026-11-05',
      reference: '虚构送货单-001',
      rows: [{ key: batch.rows[0].key, quantity: '500' }],
    },
    actor,
  );
  const movements = f.ops.movements({ action: 'purchase', itemId: f.item.id })
    .map((m) => [Number(m.customer_order_id), m.delta_units]);
  assert.deepEqual(movements.sort((x, y) => x[0] - y[0]), [
    [f.a.id, 300_000],
    [f.b.id, 200_000],
  ].sort((x, y) => x[0] - y[0]));
  for (const order of [f.a, f.b]) assert.equal(trackedOrder(f.store, order.id, true)?.materialProgress, 'done');
});
