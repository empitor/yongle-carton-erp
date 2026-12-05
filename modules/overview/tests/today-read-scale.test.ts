// 今日页（modules/overview/server/workbench.ts 的 buildToday）：先在 SQL 里圈出要用的订单、生产任务、采购单、库存品编号，
// 再按编号批量组装，不把全部历史读出来再筛；办完没归档的历史从 30 份涨到 300 份，发出的语句和读出的行数都不变，今日页的回答不变。
// 内存库、虚构数据；历史按一份办完的样板在库里照抄（不经业务服务），只为把表撑大。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Store } from '../../core/server/index.js';
import { changeLifecycle } from '../../lifecycle/server/index.js';
import { OrderBatchService } from '../../operations/server/index.js';
import { buildToday } from '../server/workbench.js';
import { clerk, flowFixture, orderOf } from '../../../tests/support/flow-fixture.js';
import { orderedPurchase, saveDoc } from '../../../tests/support/receive-fixture.js';
import { readsOf } from '../../../tests/support/sql-reads.js';
import { copyRow, prepared } from './read-scale-fixture.js';

const DAY = '2026-11-20',
  PAST = '2026-10-15';

/** 单据内容里指向订单、订单明细、生产任务、采购明细的几项，换成抄出来的那份 */
type Copied = { order: number; line: number; task: number; purchase: number; purchaseLine: number };
function remapDocument(text: string, to: Copied) {
  const keys: Record<string, keyof Copied> = { orderId: 'order', orderLineId: 'line', taskId: 'task', purchaseId: 'purchase', purchaseLineId: 'purchaseLine' };
  return JSON.stringify(JSON.parse(text), (key: string, value: unknown) => {
    if (key === 'orderIds') return [to.order];
    const target = keys[key];
    return target && typeof value === 'number' ? to[target] : value;
  });
}
const documentText = (store: Store, id: number) => String(prepared(store, 'SELECT document FROM flow_documents WHERE id=?').get(id)?.document);
/** 抄一张单据：单号加后缀，内容和关联（flow_refs）里指向的订单、明细、任务、采购换成 to 里的 */
function copyDocument(store: Store, id: number, suffix: string, to: Copied) {
  const copied = copyRow(store, 'flow_documents', id, { number: 'H' + suffix + '-' + id, document: remapDocument(documentText(store, id), to) });
  prepared(
    store,
    `INSERT INTO flow_refs(document_id,customer_id,supplier_id,product_id,order_id,order_line_id,purchase_id,purchase_line_id,stock_id,task_id,site_id)
      SELECT ?,customer_id,supplier_id,product_id,iif(order_id IS NULL,NULL,?),iif(order_line_id IS NULL,NULL,?),
        iif(purchase_id IS NULL,NULL,?),iif(purchase_line_id IS NULL,NULL,?),stock_id,iif(task_id IS NULL,NULL,?),site_id
      FROM flow_refs WHERE document_id=?`,
  ).run(copied, to.order, to.line, to.purchase, to.purchaseLine, to.task, id);
  return copied;
}

/**
 * 历史样板（上个月办完、没归档）：已发货的订单 old（任务完工、送货出库），给它订的纸板已到齐（采购单已订货、预计到货已过）。
 * 今天的事：进行中的订单 active（交期 11-25，计划今天的生产任务，给它订料的采购单待订货，今天计划的待送货单）；
 * 交期已过还没做的订单 late（上个月下单）；这个月下单、已发货又归档的 shipped；没库存的纸板 empty。
 */
function world() {
  const f = flowFixture();
  const p = orderedPurchase(f, clerk);
  const arrival = p.receive('1000', '虚构送货-历史').arrival;
  const old = f.order(10, { orderDate: '2026-10-05', deliveryDate: PAST });
  f.store.db.prepare('UPDATE purchases SET customer_order_id=?,expected_date=? WHERE id=?').run(old.id, PAST, p.purchase.id);
  const oldTask = f.task({ productId: f.product.id, quantity: '10', unit: '只', orderIds: [old.id], date: PAST, plannedDate: PAST });
  const made = f.confirm('production', {
    date: PAST, taskId: oldTask.id, productId: f.product.id, finishedStockId: f.finished.id, goodQuantity: '10', scrapQuantity: '0',
    operator: '虚构机长', materials: [{ stockId: f.raw.id, issued: '1', returned: '0' }],
  });
  const shipped = saveDoc(f.flow, 'delivery', { date: '2026-10-16', customerId: f.customer.id, lines: [{ orderId: old.id, orderLineId: old.lines[0].id, stockId: f.finished.id, quantity: '10' }] }, clerk);
  f.confirmId(shipped.id, { shipDate: '2026-10-16' });
  assert.equal(orderOf(f.store, old.id).status, '已发货');

  f.stockIn('30');
  const active = f.order(100, { orderDate: '2026-11-03', deliveryDate: '2026-11-25' }),
    late = f.order(20, { orderDate: '2026-10-20', deliveryDate: '2026-11-10' }),
    monthShipped = f.order(5, { orderDate: '2026-11-02', status: '已发货' });
  assert.ok(changeLifecycle(f.store, 'orders', { action: 'archive', items: [{ id: monthShipped.id, version: monthShipped.version }] }, clerk).results[0].success);
  const task = f.task({ productId: f.product.id, quantity: '100', unit: '只', orderIds: [active.id], date: DAY, plannedDate: DAY });
  const toOrder = f.ops.savePurchase(
    { supplierId: f.supplier.id, customerOrderId: active.id, orderDate: '2026-11-04', status: '待订货', lines: [{ ...f.raw, stockItemId: f.raw.id, quantity: '200', unitPrice: '2', priceBasis: 'quantity' }] },
    clerk,
  );
  const draft = saveDoc(f.flow, 'delivery', { date: DAY, plannedDate: DAY, customerId: f.customer.id, lines: [{ orderId: active.id, orderLineId: active.lines[0].id, stockId: f.finished.id, quantity: '10' }] }, clerk);
  const empty = f.base.raw({ name: '虚构零库存纸板' });
  // 已订货、预计 11-18 到、只到了一部分的纸板：今天该到还没到齐，订货单上安排 11-18 前到齐
  const due = orderedPurchase(f, clerk, ['500']);
  due.receive('100', '虚构送货-部分', { date: '2026-11-05' });
  f.store.db.prepare('UPDATE purchases SET expected_date=? WHERE id=?').run('2026-11-18', due.purchase.id);
  const batch = due.batch();
  new OrderBatchService(f.store).saveSchedule(batch.id, { expectedVersion: batch.version, schedule: [{ rowKey: batch.rows[0].key, quantity: '500', dueDate: '2026-11-18' }] }, clerk);
  const template = { old, oldTask, made, purchase: p.purchase, purchaseLine: p.current().lines[0].id, arrival, raw: f.raw };
  return { ...f, active, late, monthShipped, task, toOrder, draft, empty, due: due.purchase, dueBatch: batch.id, template };
}
type World = ReturnType<typeof world>;

/** 照样板抄第 from 到 to 份历史：订单和明细、生产任务、完工单、采购单和明细、到货单，再抄一种有库存的纸板 */
function seedHistory(w: World, from: number, to: number) {
  const { store } = w,
    t = w.template;
  const movement = String(store.db.prepare('SELECT id FROM stock_movements WHERE item_id=? ORDER BY rowid LIMIT 1').get(t.raw.id)?.id);
  store.db.exec('BEGIN');
  for (let i = from; i <= to; i++) {
    const suffix = String(i);
    const order = copyRow(store, 'orders', t.old.id, { number: t.old.number + '-H' + suffix });
    const line = copyRow(store, 'order_lines', t.old.lines[0].id, { order_id: order });
    const purchase = copyRow(store, 'purchases', t.purchase.id, { number: t.purchase.number + '-H' + suffix, customer_order_id: order });
    const purchaseLine = copyRow(store, 'purchase_lines', t.purchaseLine, { purchase_id: purchase });
    const ids: Copied = { order, line, task: 0, purchase, purchaseLine };
    ids.task = copyDocument(store, t.oldTask.id, suffix, ids);
    copyDocument(store, t.made.id, suffix, ids);
    copyDocument(store, t.arrival.id, suffix, ids);
    const raw = copyRow(store, 'stock_items', t.raw.id, { raw_key: 'history-' + suffix });
    copyRow(store, 'stock_movements', movement, { id: movement + '-H' + suffix, item_id: raw });
  }
  store.db.exec('COMMIT');
}

/** 不带范围的整表读法：全部订单、全部生产任务（或单据）、全部采购明细、全部库存品的结余 */
const wholeTable = (sql: string) =>
  /FROM orders ORDER BY|^SELECT \* FROM flow_documents WHERE kind=\? ORDER BY|FROM purchase_lines ORDER BY id|FROM stock_movements GROUP BY item_id|^SELECT \* FROM purchases ORDER BY/.test(sql);

test('今日页：历史 30 份和 300 份发出的语句、读出的行数一样多，不整表读订单、任务、采购、库存；回答不变', () => {
  const w = world();
  try {
    const measure = (n: number, seeded: number) => {
      seedHistory(w, seeded + 1, n);
      const m = readsOf(w.store, () => buildToday(w.store, DAY));
      assert.deepEqual(m.seen.filter(wholeTable), [], '不整表读');
      return { reads: [m.seen.length, m.rows], result: m.result };
    };
    const small = measure(30, 0),
      large = measure(300, 30);
    assert.deepEqual(large.reads, small.reads, '30 份和 300 份：' + JSON.stringify(small.reads) + ' / ' + JSON.stringify(large.reads));
    assert.deepEqual(large.result, small.result);
    // 改前的实现跑出来的回答（历史不影响今日页）：只有交期已过的 late 有货能发；active 已经订料、排产、排了送货，不进待办；
    // due 预计 11-18 到、还差 400 张
    const lateRow = {
      id: w.late.id, number: w.late.number, customerName: '虚构客户', deliveryDate: '2026-11-10', status: '已确认',
      shippingProgress: '未发货', materialProgress: 'none', summary: '虚构纸箱', lateDays: 10,
    };
    assert.deepEqual(small.result, {
      date: DAY,
      // 这个月下单的 active 100 只、已归档的 monthShipped 5 只，各 1 元
      summary: { monthOrderCents: 10500, monthShippedAmount: '0.0000000' },
      overdue: [lateRow],
      todo: [{ ...lateRow, group: 'ship', mismatches: [], step: { kind: 'delivery', title: '建送货单', label: '建送货单', params: { order: String(w.late.id) } } }],
      unscheduled: [],
      ready: [],
      specMismatch: [],
      toOrder: [{ id: w.toOrder.id, number: w.toOrder.number, supplierName: '虚构供应商', expectedDate: null, summary: '虚构纸板' }],
      arrivalsDue: [{ id: w.due.id, number: w.due.number, supplierName: '虚构供应商', expectedDate: '2026-11-18', summary: '虚构纸板' }],
      draftDeliveries: [{ id: w.draft.id, number: w.draft.number, customerName: '虚构客户', plannedDate: DAY }],
      schedule: {
        arrivals: [{ id: 'batch-' + w.dueBatch + '-0', batchId: w.dueBatch, overdue: true, dueDate: '2026-11-18', label: '逾期 虚构供应商 虚构纸板 还差 400 张（2026-11-18 前该到）' }],
        tasks: [{ id: w.task.id, label: '虚构纸箱 100 只' }], deliveries: [{ id: w.draft.id, label: '虚构客户 虚构纸箱' }],
      },
      zeroStock: [{ id: w.empty.id, name: '虚构零库存纸板', onOrder: '0' }],
    });
  } finally {
    w.store.close();
  }
});
