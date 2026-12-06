// 几家插座都有的读法（形状在 modules/sales/server/sockets/shared-reads.ts）怎么验：各插座的验收测试把自己的成员传进来，
// 每家都按同一套断言跑一遍。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import type { salesForFinanceFacts, salesForFlow, salesForImport, salesForOperations, salesForOverview } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';

// 共用读法的形状各家插座是同一份，这里经出口借几家插座的类型取
type SalesRecords = (typeof salesForFlow)['records'];
type TrackOrders = (typeof salesForOverview)['trackOrders'];
type CustomerNames = (typeof salesForFlow)['customerNames'];
type OrderCustomers = (typeof salesForFinanceFacts)['orderCustomers'];
type ProductOwners = (typeof salesForOperations)['productOwners'];
type DeletionIds = (typeof salesForFlow)['deletionIds'];
type FulfillmentSummary = (typeof salesForFlow)['fulfillmentSummary'];
type OrderIdsFor = (typeof salesForOverview)['orderIdsFor'];
type OrderNumbers = (typeof salesForImport)['orderNumbers'];

function fixture() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构读法客户' });
  const product = base.product({ name: '虚构读法纸箱', customerId: customer.id });
  const loose = base.product({ name: '虚构没定客户纸箱' });
  const order = base.order(customer, [base.line(product, 100)]);
  return { base, store: base.store, customer, product, loose, order };
}

function withFixture(check: (f: ReturnType<typeof fixture>) => void) {
  const f = fixture();
  try {
    check(f);
  } finally {
    f.store.close();
  }
}

/** 客户、产品按编号或全部读，归档的说了才读；订单一张、几张、全部，订单号和客户名 */
export function checkRecords(records: SalesRecords) {
  withFixture((f) => {
    const read = records(f.store);
    const other = f.base.customer({ name: '虚构归档客户' });
    f.store.markArchived('customers', other.id, actor.id);
    assert.deepEqual(read.customers().map((c) => c.id), [f.customer.id]);
    assert.deepEqual(read.customers(true).map((c) => c.id), [other.id, f.customer.id], '新建的排前面');
    assert.deepEqual(read.customers(true, [other.id]).map((c) => c.name), ['虚构归档客户']);
    assert.deepEqual(read.customers(true, []), []);
    assert.equal(read.customer(other.id), undefined);
    assert.equal(read.customer(other.id, true)?.name, '虚构归档客户');
    assert.deepEqual(read.products().map((p) => [p.name, p.customerName]), [['虚构没定客户纸箱', undefined], ['虚构读法纸箱', '虚构读法客户']]);
    assert.equal(read.product(f.product.id)?.customerId, f.customer.id);
    f.store.markArchived('products', f.product.id, actor.id);
    assert.deepEqual(read.products().map((p) => p.id), [f.loose.id]);
    assert.equal(read.product(f.product.id), undefined);
    assert.equal(read.product(f.product.id, true)?.id, f.product.id);
  });
  withFixture((f) => {
    const read = records(f.store);
    assert.equal(read.order(f.order.id)?.lines[0].quantity, 100);
    assert.equal(read.order(f.order.id + 99), undefined);
    assert.deepEqual(read.orders().map((o) => o.id), [f.order.id]);
    assert.deepEqual(read.ordersByIds([f.order.id]).map((o) => o.id), [f.order.id]);
    assert.deepEqual(read.ordersByIds([]), []);
    f.store.markArchived('orders', f.order.id, actor.id);
    assert.deepEqual(read.orders(), []);
    assert.deepEqual(read.orders(true).map((o) => o.id), [f.order.id]);
    assert.deepEqual(read.ordersByIds([f.order.id], true).map((o) => o.id), [f.order.id]);
    assert.deepEqual([...read.orderLabels([f.order.id]).values()], [{ id: f.order.id, number: f.order.number, customerName: '虚构读法客户' }]);
    assert.equal(read.orderLabels([]).size, 0);
  });
}

/** 订单补上送货进度，顺序照给的（records 是同一插座的读法，拿订单用） */
export function checkTrackOrders(trackOrders: TrackOrders, records: SalesRecords) {
  withFixture((f) => {
    const [tracked] = trackOrders(f.store, records(f.store).ordersByIds([f.order.id]));
    assert.equal(tracked.id, f.order.id);
    assert.equal(tracked.shippingProgress, '未发货');
    assert.equal(tracked.lines[0].shippingStatus, '未发货');
    assert.deepEqual(trackOrders(f.store, []), []);
  });
}

/** 客户名：键照给的，没有的不在里面 */
export function checkCustomerNames(customerNames: CustomerNames) {
  withFixture((f) => {
    assert.deepEqual([...customerNames(f.store.db, [f.customer.id, f.customer.id + 99])], [[f.customer.id, '虚构读法客户']]);
    assert.deepEqual([...customerNames(f.store.db, [String(f.customer.id)])], [[String(f.customer.id), '虚构读法客户']]);
    assert.equal(customerNames(f.store.db, []).size, 0);
  });
}

/** 订单的客户 */
export function checkOrderCustomers(orderCustomers: OrderCustomers) {
  withFixture((f) => {
    assert.deepEqual([...orderCustomers(f.store.db, [f.order.id])], [[f.order.id, f.customer.id]]);
  });
}

/** 按客户、产品圈订单编号，都不给是全部 */
export function checkOrderIdsFor(orderIdsFor: OrderIdsFor) {
  withFixture((f) => {
    assert.deepEqual(orderIdsFor(f.store, {}), [f.order.id]);
    assert.deepEqual(orderIdsFor(f.store, { customerId: f.customer.id }), [f.order.id]);
    assert.deepEqual(orderIdsFor(f.store, { productIds: [f.product.id] }), [f.order.id]);
    assert.deepEqual(orderIdsFor(f.store, { productIds: [f.loose.id] }), []);
    assert.deepEqual(orderIdsFor(f.store, { customerId: f.customer.id + 99, productIds: [f.product.id] }), []);
  });
}

/** 订单号；空列表回空的 */
export function checkOrderNumbers(orderNumbers: OrderNumbers) {
  withFixture((f) => {
    assert.deepEqual([...orderNumbers(f.store, [f.order.id])], [[f.order.id, f.order.number]]);
    assert.equal(orderNumbers(f.store, []).size, 0);
  });
}

/** 产品归谁，没定客户的是 null */
export function checkProductOwners(productOwners: ProductOwners) {
  withFixture((f) => {
    assert.deepEqual([...productOwners(f.store, [f.product.id, f.loose.id])], [[f.product.id, f.customer.id], [f.loose.id, null]]);
  });
}

/** 删除计算：要删的客户、订单、明细、产品的编号 */
export function checkDeletionIds(deletionIds: DeletionIds) {
  const graph = { ids: (table: string) => new Set([table]) };
  const ids = deletionIds(graph);
  assert.deepEqual([...ids.customers, ...ids.orders, ...ids.lines, ...ids.products], ['customers', 'orders', 'order_lines', 'products']);
}

/** 整张单的进度：按每行状态汇总 */
export function checkFulfillmentSummary(fulfillmentSummary: FulfillmentSummary) {
  const sum = (states: ('已到齐' | '部分到货' | '未到货')[]) => fulfillmentSummary(states, '已到齐', '部分到货', '未到货');
  assert.deepEqual(sum(['已到齐', '已到齐']), { progress: '已到齐', completedLines: 2, totalLines: 2 });
  assert.deepEqual(sum(['已到齐', '未到货']), { progress: '部分到货', completedLines: 1, totalLines: 2 });
  assert.deepEqual(sum(['未到货']), { progress: '未到货', completedLines: 0, totalLines: 1 });
  assert.deepEqual(sum([]), { progress: '未到货', completedLines: 0, totalLines: 0 });
}
