// 采购明细关联订单的存储约束、查询索引与保存规则。
import { rows } from '../schema/rows.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { localAdministratorActor, one, parseStoredJson, type Store } from '../../core/server/index.js';
import { OrderBatchService } from '../server/index.js';
import { updatePurchaseLineDocument } from '../server/ledger/ledger.js';
import { purchaseOrderLinkSql } from '../server/ledger/purchase-rows.js';
import { purchaseLineDocumentSchema } from '../shared/index.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { purchaseLinksFixture } from '../../../tests/support/purchase-links-fixture.js';

/** 库里存的样子：每行的订单外键列，和 JSON 里有没有 customerOrderId 这个键（应该一直没有） */
const storedLinks = (store: Store, purchaseId: number) =>
  store.db
    .prepare("SELECT customer_order_id AS orderId,json_type(document,'$.customerOrderId') AS inJson FROM purchase_lines WHERE purchase_id=? ORDER BY id")
    .all(purchaseId)
    .map((r) => [r.orderId === null ? null : Number(r.orderId), r.inJson]);

test('采购明细关联的订单是真外键列：JSON 里再存一份、指向不存在的订单都被数据库拒绝；按订单找采购用得上索引', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  const db = f.store.db,
    line = f.purchase.lines[0];
  assert.throws(
    () => db.prepare("UPDATE purchase_lines SET document=json_set(document,'$.customerOrderId',?) WHERE id=?").run(f.b.id, line.id),
    /CHECK constraint failed/,
  );
  assert.throws(
    () => db.prepare("UPDATE purchase_lines SET document=json_set(document,'$.customerOrderId',json('null')) WHERE id=?").run(line.id),
    /CHECK constraint failed/,
    'JSON 里写成 null 也不行',
  );
  assert.throws(() => db.prepare("UPDATE purchase_lines SET document='[]' WHERE id=?").run(line.id), /CHECK constraint failed/);
  assert.throws(() => db.prepare('UPDATE purchase_lines SET customer_order_id=? WHERE id=?').run(999, line.id), /FOREIGN KEY constraint failed/);
  // 库存品改了规格去对齐明细内容时，传进来的对象带着 customerOrderId 也不会写进 JSON，列不动
  const stored = one(db, rows.purchase_lines.pick({ document: true }), 'SELECT document FROM purchase_lines WHERE id=?', line.id);
  assert.ok(stored, '采购明细在库里');
  const document = parseStoredJson(purchaseLineDocumentSchema, stored.document, 'purchase_lines.document 第 ' + line.id + ' 行');
  updatePurchaseLineDocument(f.store, line.id, { ...document, customerOrderId: f.b.id, notes: '虚构对齐' });
  assert.deepEqual(storedLinks(f.store, f.purchase.id), [[f.a.id, null], [f.b.id, null]]);
  assert.equal(f.ops.views.purchases(true, f.purchase.id)[0].lines[0].notes, '虚构对齐');
  const plan = db
    .prepare('EXPLAIN QUERY PLAN SELECT purchase_id FROM (' + purchaseOrderLinkSql + ') WHERE order_id=?')
    .all(f.a.id)
    .map((r) => String(r.detail))
    .join(' | ');
  assert.match(plan, /purchase_lines_customer_order/, plan);
  assert.doesNotMatch(plan, /SCAN purchase_lines/, plan);
});

test('本机管理员改采购单（明细编号保留）：换关联的订单、清空、加一行，列跟着变', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  const admin = localAdministratorActor({ ...actor, role: 'super_admin', superAdminMode: true, superAdminUntil: Date.now() + 3600000 });
  const current = f.ops.views.purchases(true, f.purchase.id)[0];
  const { id: _itemId, ...spec } = f.item;
  const saved = f.ops.savePurchase(
    {
      ...current,
      status: current.baseStatus,
      lines: [
        { ...current.lines[0], customerOrderId: f.b.id },
        { ...current.lines[1], customerOrderId: null },
        { ...spec, stockItemId: f.item.id, customerOrderId: f.a.id, quantity: '50', unitPrice: '1.2', priceBasis: 'quantity' },
      ],
    },
    admin,
    f.purchase.id,
  );
  assert.deepEqual(saved.lines.slice(0, 2).map((l) => l.id), current.lines.map((l) => l.id), '原有两行的编号不变');
  assert.deepEqual(saved.lines.map((l) => l.customerOrderId), [f.b.id, null, f.a.id]);
  assert.deepEqual(storedLinks(f.store, f.purchase.id), [[f.b.id, null], [null, null], [f.a.id, null]]);
  assert.deepEqual(saved.orderIds.sort(), [f.a.id, f.b.id].sort());
});

test('明细关联的订单不存在就拒绝保存', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  const current = f.ops.views.purchases(true, f.purchase.id)[0];
  assert.throws(
    () =>
      f.ops.savePurchase(
        {
          ...current,
          status: current.baseStatus,
          lines: current.lines.map((l, i) => (i === 0 ? { ...l, customerOrderId: 999 } : l)),
        },
        actor,
        f.purchase.id,
      ),
    /明细关联的客户订单不存在/,
  );
});

test('已有到货后仍可改每行关联的订单，其他内容不动', (t) => {
  const f = purchaseLinksFixture();
  t.after(() => f.store.close());
  let current = f.ops.views.purchases(true, f.purchase.id)[0];
  f.ops.savePurchase({ ...current, status: '已订货' }, actor, f.purchase.id);
  const batches = new OrderBatchService(f.store);
  const batchId = batches.batchIdOf(f.purchase.id) ?? assert.fail('改成已订货后应该有订货单');
  const batch = batches.view(batchId);
  f.ops.registerArrival(
    { batchId },
    { expectedVersion: batch.version, requestId: randomUUID(), date: '2026-11-05', reference: '虚构送货单-002', rows: [{ key: batch.rows[0].key, quantity: '100' }] },
    actor,
  );
  current = f.ops.views.purchases(true, f.purchase.id)[0];
  const saved = f.ops.savePurchase(
    {
      ...current,
      status: current.baseStatus,
      lines: current.lines.map((l) => ({ ...l, customerOrderId: f.a.id })),
    },
    { ...actor, localAdministrator: false },
    f.purchase.id,
  );
  assert.deepEqual(saved.orderIds, [f.a.id]);
  assert.deepEqual(saved.lines.map((l) => l.quantity), ['300', '200']);
  assert.deepEqual(storedLinks(f.store, f.purchase.id), [[f.a.id, null], [f.a.id, null]]);
});
