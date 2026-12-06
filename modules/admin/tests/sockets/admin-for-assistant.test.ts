// 插座 adminForAssistant 除工具外的几样：记录模块对照（含页面报的记录换成记录模块）、记录链接、删除方案换库存处理、
// 识别工作区哪几种动作算删除、从收件新建订单。
// 重写数据管理时靠这些测试判断插座有没有接对。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { pageParams } from '../../../core/shared/index.js';
import { flowDocHref } from '../../../flow/shared/index.js';
import { Store } from '../../../core/server/index.js';
import { adminForAssistant } from '../../server/index.js';
import { businessBase } from '../../../../tests/support/business-base-fixture.js';
import { owner } from '../../../../tests/support/data-management-fixture.js';
import { readAs } from '../../../../tests/support/read-result.js';
import { salesWrites } from '../../../../tests/support/sales-writes.js';
import { adminTools } from './admin-for-assistant-run.js';

const { recordModules, recordLink, withInventoryPolicy, workspaceDeletes, newOrder } = adminForAssistant;

test('识别工作区的动作只有删除算删除（原件、识别结果一起删，找不回），归档、复制、打开、恢复不算', () => {
  assert.deepEqual(workspaceDeletes, ['delete']);
});

test('记录模块对照只有一份：每个记录模块换成全站记录种类，页面会报的每种记录都换得回记录模块', () => {
  assert.equal(recordModules.names[0], 'customers', '顺序就是给模型看的顺序');
  assert.equal(recordModules.recordKindOf('raw_inventory'), 'stock_items');
  assert.equal(recordModules.stockKindOf('finished_inventory'), 'finished');
  assert.equal(recordModules.stockKindOf('orders'), undefined);
  assert.equal(recordModules.isModule('raw_inventory'), true);
  assert.equal(recordModules.isModule('stock_items'), false);
  assert.equal(recordModules.isModule(1), false);
  assert.equal(pageParams('warehouse', recordModules.pages.raw_inventory).kind, 'raw', '有专门页面的模块按模块名打开那一页');
  assert.equal(recordModules.pages.customers, undefined, '没有专门页面的不在里面');
  assert.ok(Object.keys(recordModules.pages).every(recordModules.isModule));
  const store = new Store(':memory:');
  try {
    for (const record of recordModules.pageKinds) {
      if (record === 'stock_items') continue;
      const module = recordModules.moduleOfPage(store, record, 1);
      assert.ok(module, record);
      assert.equal(recordModules.recordKindOf(module), record);
    }
  } finally {
    store.close();
  }
});

test('页面报的记录换成记录模块：库存品按这一条是原材料还是成品分；不认识的种类、已经不在的库存品没有', () => {
  const base = businessBase(owner());
  try {
    const raw = base.raw(),
      finished = base.finished(base.product());
    assert.equal(recordModules.moduleOfPage(base.store, 'stock_items', raw.id), 'raw_inventory');
    assert.equal(recordModules.moduleOfPage(base.store, 'stock_items', finished.id), 'finished_inventory');
    assert.equal(recordModules.moduleOfPage(base.store, 'stock_items', finished.id + 99), undefined);
    assert.equal(recordModules.moduleOfPage(base.store, 'customers', 1), 'customers');
    assert.equal(recordModules.moduleOfPage(base.store, '虚构种类', 1), undefined);
  } finally {
    base.store.close();
  }
});

test('记录链接直接打开那一条，不靠搜索：到货单按单据编号，已归档的也直接打开，供应商页按名称搜', () => {
  assert.equal(recordLink('arrivals', { id: 7 }), flowDocHref('arrival', 7));
  assert.equal(pageParams('warehouse', recordLink('arrivals', { id: 7 })).doc, 7);
  assert.equal(recordLink('orders', { id: 5, number: 'ZX-20261101-0005' }), '#orders?order=5');
  // 已归档的也按编号直接打开，列表落到“已归档”这一档
  assert.equal(recordLink('orders', { id: 5, number: 'ZX-20261101-0005', archived: true }), '#orders?order=5&archived=1');
  assert.equal(recordLink('customers', { id: 3, name: '虚构客户', archived: true }), '#customers?record=3&archived=1');
  assert.equal(recordLink('products', { id: 4, name: '虚构纸箱', archived: true }), '#products?record=4&archived=1');
  assert.equal(recordLink('customers', { id: 3, name: '虚构客户' }), '#customers?record=3');
  assert.equal(recordLink('products', { id: 4, name: '虚构纸箱' }), '#products?record=4');
  assert.equal(recordLink('purchases', { id: 6, number: 'CG-20261101-0006' }), '#purchases?record=6');
  assert.equal(recordLink('purchases', { id: 6, number: 'CG-20261101-0006', archived: true }), '#purchases?record=6&archived=1');
  assert.equal(recordLink('raw_inventory', { id: 8, name: '虚构纸板' }), '#warehouse?kind=raw&record=8');
  assert.equal(recordLink('finished_inventory', { id: 9, name: '虚构成品', archived: true }), '#warehouse?kind=finished&record=9&archived=1');
  assert.equal(recordLink('suppliers', { id: 2, name: '虚构纸业' }), '#suppliers?q=' + encodeURIComponent('虚构纸业'));
  // 页面地址册子不登记没人读的参数：仓储页的 receipt、订单页的 view
  assert.ok(!Object.hasOwn(pageParams('warehouse', ''), 'receipt'));
  assert.ok(!Object.hasOwn(pageParams('orders', ''), 'view'));
});

test('删除方案换库存处理：删的还是那几条，按新选项重新预览，换上新的范围摘要、请求编号和库存说法', () => {
  const who = owner(),
    base = businessBase(who),
    t = adminTools(base.store);
  try {
    const supplier = base.supplier({ name: '虚构换库存供应商' }),
      raw = base.raw({ name: '虚构换库存纸板' });
    const arrival = base.flow.save(
      'arrival',
      { date: '2026-11-07', supplierId: supplier.id, reference: 'FICT-SOCKET-1', lines: [{ stockId: raw.id, item: { name: raw.name, unit: '张' }, quantity: '1000', unitPrice: '1', priceBasis: 'quantity' }] },
      who,
    );
    base.check(arrival);
    const { plan } = t.plan(who, 'records.delete', { module: 'suppliers', id: supplier.id });
    const args = z.looseObject({ module: z.string(), items: z.array(z.unknown()), inventoryPolicy: z.string().optional(), deletionDigest: z.string(), requestId: z.string() });
    const before = readAs(plan.args, args.shape);
    assert.notEqual(before.inventoryPolicy, 'preserve');
    const next = withInventoryPolicy(base.store, plan, 'preserve', who);
    const after = readAs(next.args, args.shape);
    assert.deepEqual([after.module, after.items, after.inventoryPolicy], [before.module, before.items, 'preserve']);
    assert.notEqual(after.deletionDigest, before.deletionDigest);
    assert.notEqual(after.requestId, before.requestId);
    assert.equal(next.label, plan.label);
    assert.match(String(next.warnings[0]), /^只删记录，库存数量不动/);
    assert.equal(base.ops.balance(raw.id), 1000_000, '换选项不删东西');
  } finally {
    t.close();
    base.store.close();
  }
});

test('从收件新建订单：内容和 records.propose_save 新建订单同一套核对，多给的字段拒收；保存后是一张订单', () => {
  const who = owner(),
    base = businessBase(who);
  try {
    const c = base.customer({ name: '虚构收件客户' }),
      p = base.product({ name: '虚构收件纸箱' });
    const patch = { customerId: c.id, orderDate: '2026-11-01', deliveryDate: '2026-11-20', status: '待确认', lines: [{ productId: p.id, quantity: 50, unit: '只', unitPriceCents: 120 }] };
    const input = newOrder.input(patch);
    assert.equal(input.customerId, c.id);
    assert.throws(() => newOrder.input({ ...patch, 虚构字段: 1 }));
    const order = newOrder.create(base.store, input, who);
    assert.equal(order.customerId, c.id);
    assert.equal(salesWrites(base.store).order(order.id)?.lines.length, 1);
  } finally {
    base.store.close();
  }
});
