// 单据页下拉收窄（modules/flow/web/lookups.ts、lookup-refs.ts）：下拉只读没办完的订单、采购单、生产任务；
// 单据挂着的按编号补读、补送按单号搜到的并进下拉，补送照样能选到已发完的订单。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryCandidates, flowViewSchema } from '../shared/index.js';
import { detailLookups, editorLookups } from '../web/lookups.js';
import { refIdsOf, withFound } from '../web/lookup-refs.js';
import { trackOrders } from '../../sales/tests/sales-support-fixture.js';
import { closedOrder } from '../../sales/shared/index.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { operationsForFlow } from '../../operations/server/index.js';

test('单据挂着谁：任务的订单、送货明细的订单、完工的任务、到货明细的采购单，登记过完工的任务读它的完工；去重、从小到大，空的不算', () => {
  assert.deepEqual(
    refIdsOf([
      { kind: 'task', orderIds: [7, 3], id: 11, hasProduction: false },
      { kind: 'task', orderIds: [], id: 12, hasProduction: true },
      { kind: 'delivery', lines: [{ orderId: 3 }, { orderId: null }, { orderId: 5 }] },
      { kind: 'production', taskId: 9 },
      { kind: 'production', taskId: null },
      { kind: 'arrival', lines: [{ purchaseId: 4 }, { purchaseId: 4 }, {}] },
      null,
      undefined,
    ]),
    { orders: [3, 5, 7], purchases: [4], tasks: [9], productions: [12] },
  );
  // 补读、搜到的放前面，同一张只留一次
  assert.deepEqual(
    withFound([{ id: 2, n: 'found' }], [{ id: 1, n: 'listed' }, { id: 2, n: 'listed' }]),
    [{ id: 2, n: 'found' }, { id: 1, n: 'listed' }],
  );
});

test('详情不读整份订单、采购单、任务清单：挂着的按编号补读；只有还没存采购单的待入库明细按待到货的采购单找', () => {
  const head = { number: 'DH-虚构-1', status: 'draft', version: 1, actorName: '虚构经办人', archived: false, date: '2026-11-01' };
  const head2 = { createdAt: '2026-11-01T02:00:00.000Z', updatedAt: '2026-11-01T02:00:00.000Z' };
  const arrival = (line: Record<string, unknown>) =>
    flowViewSchema('arrival').parse({
      ...head,
      ...head2,
      id: 1,
      kind: 'arrival',
      supplierId: 3,
      supplierName: '虚构供应商',
      reference: 'SD-虚构-1',
      lines: [{ item: { name: '虚构E三层' }, quantity: '100', ...line }],
    });
  assert.deepEqual(detailLookups(arrival({ purchaseId: 1, purchaseLineId: 2 })), [], '挂着的采购单按编号补读');
  assert.deepEqual(detailLookups(arrival({ purchaseLineId: 2 })), [['purchases', false]]);
  const task = (hasProduction: boolean) =>
    flowViewSchema('task').parse({
      ...head,
      ...head2,
      id: 2,
      kind: 'task',
      plannedDate: '2026-11-03',
      productId: 2,
      quantity: '100',
      hasProduction,
      actualDate: null,
      actualStartDate: null,
      actualCompletionDate: null,
      completed: '0',
      pendingCompleted: '0',
      progress: 0,
    });
  assert.deepEqual(detailLookups(task(false)), [], '任务挂的订单按编号补读，不读订单清单');
  assert.deepEqual(detailLookups(task(true)), [['items', false]], '完工记录按任务读，不读整份完工清单');
  // 编辑窗：到货不选采购单，完工不选订单
  assert.ok(!editorLookups.arrival.includes('purchases'));
  assert.ok(!editorLookups.production.includes('orders'));
});

test('补送：已发完的订单不在下拉里，按单号搜到并进来后，勾了超订单发货就能选；不勾照旧选不到', () => {
  const base = businessBase(actor);
  try {
    const customer = base.customer({ name: '虚构补送客户' }),
      product = base.product({ name: '虚构补送纸箱' });
    const shipped = base.order(customer, [base.line(product, 100)], { status: '已发货' });
    base.finished(product, {}, { quantity: '50', date: '2026-11-01' });
    const item = operationsForFlow.stock(base.flow.store).views.items(true).find((i) => i.productId === product.id);
    assert.ok(item);
    // 下拉读的是订单“待处理”（服务端口径在 modules/sales/tests/order-lookups.test.ts），按单号搜到的是这张已发完的
    const all = trackOrders(base.store, salesWrites(base.store).orders());
    const pending = all.filter((o) => !closedOrder(o)),
      found = all.filter((o) => o.id === shipped.id);
    assert.ok(!pending.some((o) => o.id === shipped.id), '已发完的不在下拉里');
    assert.equal(deliveryCandidates(item, customer.id, pending, true).length, 0);
    const merged = withFound(found, pending);
    assert.deepEqual(deliveryCandidates(item, customer.id, merged, true).map((c) => c.orderId), [shipped.id]);
    assert.equal(deliveryCandidates(item, customer.id, merged, false).length, 0, '不勾超订单发货选不到已发完的');
  } finally {
    base.store.close();
  }
});
