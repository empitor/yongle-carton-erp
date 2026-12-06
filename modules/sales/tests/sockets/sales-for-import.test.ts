// 插座 salesForImport：客户产品订单交给识别导入服务端的读法（客户、产品、订单，订单带送货和备料进度），正式导入的保存入口和查重。
// 识别导入的订单导入命令按它读档案和导入出来的订单；重写客户产品订单时靠这些测试判断插座有没有接对。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { salesForImport } from '../../server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { markArchived } from '../../../core/tests/core-support-fixture.js';
import { actor, grant, pageActor } from '../../../../tests/support/actor-fixture.js';

function scene() {
  const base = businessBase(actor);
  const customer = base.customer({ name: '虚构插座客户' });
  const box = base.product({ name: '虚构插座纸箱甲', customerId: customer.id });
  const other = base.product({ name: '虚构插座纸箱乙' });
  const order = base.order(customer, [base.line(box, 100), base.line(other, 50)]);
  return { base, customer, box, other, order };
}

test('records：按库读客户、产品、订单；不含归档的是默认，要归档的说明；ids 给了只读这几个产品', () => {
  const { base, customer, box, other, order } = scene();
  try {
    const read = salesForImport.records(base.store);
    assert.deepEqual(read.products().map((p) => p.name).sort(), ['虚构插座纸箱乙', '虚构插座纸箱甲'].sort());
    assert.deepEqual(read.products(false, [other.id]).map((p) => p.id), [other.id]);
    assert.equal(read.customer(customer.id)?.name, '虚构插座客户');
    assert.equal(read.customer(customer.id + 100), undefined, '没有这位客户是 undefined');
    const found = read.order(order.id);
    assert.equal(found?.customerId, customer.id);
    assert.deepEqual(found?.lines.map((l) => l.productId), [box.id, other.id]);
    markArchived(base.store, 'products', box.id, actor);
    assert.deepEqual(read.products().map((p) => p.id), [other.id], '归档的产品默认不读');
    assert.deepEqual(read.products(true, [box.id]).map((p) => p.name), ['虚构插座纸箱甲'], '说了含归档才读得到');
  } finally {
    base.store.close();
  }
});

test('trackedOrder：订单带上送货和备料进度（和订单页同一份）；没有这张是 undefined，归档的说了才读', () => {
  const { base, order } = scene();
  try {
    const tracked = salesForImport.trackedOrder(base.store, order.id);
    assert.equal(tracked?.number, order.number);
    assert.equal(tracked?.lines.length, 2);
    assert.equal(tracked?.materialProgress, 'none', '还没备料');
    assert.deepEqual(tracked?.lines.map((l) => [l.shippedQuantity, l.remainingQuantity]), [[0, 100], [0, 50]], '每行带送货进度');
    assert.equal(salesForImport.trackedOrder(base.store, order.id + 100), undefined);
    markArchived(base.store, 'orders', order.id, actor);
    assert.equal(salesForImport.trackedOrder(base.store, order.id), undefined, '归档的默认不读');
    assert.equal(salesForImport.trackedOrder(base.store, order.id, true)?.id, order.id);
  } finally {
    base.store.close();
  }
});

test('saveBusinessRecord：正式导入新建，要业务编辑和执行导入权限，要在导入的事务里', () => {
  const { base } = scene();
  try {
    const importer = pageActor({ id: actor.id, name: actor.name, role: actor.role, permissions: grant('business:edit', 'import:execute') });
    const create = { entity: 'customers', action: 'create', input: { name: '虚构导入客户' } } as const;
    assert.throws(() => salesForImport.saveBusinessRecord(base.store, create, { source: 'formal-import', actor: importer }), /导入事务/);
    base.store.db.exec('BEGIN');
    const created = salesForImport.saveBusinessRecord(base.store, create, { source: 'formal-import', actor: importer });
    base.store.db.exec('COMMIT');
    assert.equal(salesForImport.records(base.store).customer(created.id)?.name, '虚构导入客户');
    const reader = pageActor({ id: actor.id, name: actor.name, role: actor.role, permissions: grant() });
    assert.throws(() => salesForImport.saveBusinessRecord(base.store, { entity: 'customers', action: 'create', input: { name: '虚构没权限' } }, { source: 'formal-import', actor: reader }));
  } finally {
    base.store.close();
  }
});

test('duplicateCustomers：名字查重键相同的已有客户（全角半角、大小写、空白不算区别，含归档）', () => {
  const { base, customer } = scene();
  try {
    markArchived(base.store, 'customers', customer.id, actor);
    assert.deepEqual(salesForImport.duplicateCustomers(base.store, ' 虚构插座客户 '), [{ id: customer.id, name: '虚构插座客户', archived: true }]);
    assert.deepEqual(salesForImport.duplicateCustomers(base.store, '虚构别家'), []);
  } finally {
    base.store.close();
  }
});

test('assertNewProductAllowed、describeProduct：料号相同、同名同尺寸材质的拦；同名不同尺寸的确认过才放行', () => {
  const { base, customer } = scene();
  try {
    const spec = { length: 300, width: 200, height: 100, dimensionUnit: 'mm', material: 'K=K', flute: 'BC' };
    base.product({ name: '虚构查重纸箱', customerId: customer.id, customerProductCode: 'LH-虚构-1', ...spec });
    const input = { name: '虚构新纸箱', customerId: customer.id, customerProductCode: 'lh-虚构-1' };
    assert.throws(() => salesForImport.assertNewProductAllowed(base.store, input, true), /客户料号/);
    assert.throws(() => salesForImport.assertNewProductAllowed(base.store, { name: '虚构查重纸箱', customerId: customer.id, ...spec }, true), /尺寸、材质都相同/);
    const other = { name: '虚构查重纸箱', customerId: customer.id, ...spec, length: 400 };
    assert.throws(() => salesForImport.assertNewProductAllowed(base.store, other, false), /同名产品/);
    const found = salesForImport.assertNewProductAllowed(base.store, other, true);
    assert.deepEqual(found.sameName.map((p) => p.name), ['虚构查重纸箱']);
    assert.match(salesForImport.describeProduct(found.sameName[0]), /^虚构查重纸箱（.*料号 LH-虚构-1）$/);
    assert.equal(salesForImport.describeProduct({ name: '虚构空纸箱', archived: true }), '虚构空纸箱（没写尺寸材质，已归档）');
  } finally {
    base.store.close();
  }
});

test('assertPlannedProductsUnique：同一批计划新建的不同产品之间料号相同就拦，说是哪两行', () => {
  const item = (key: string, line: number, code: string) => ({ key, line, input: { name: '虚构批内纸箱' + key, customerProductCode: code } });
  salesForImport.assertPlannedProductsUnique([item('a', 1, 'LH-1'), item('b', 2, 'LH-2'), item('a', 3, 'LH-1')]);
  assert.throws(() => salesForImport.assertPlannedProductsUnique([item('a', 1, 'LH-1'), item('b', 2, 'lh-1')]), /第 2 行和第 1 行客户料号/);
});
