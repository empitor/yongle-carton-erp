// 数据管理的列表按页读、按单号或名称搜，编辑窗的关联候选按关键字搜、按编号补读（modules/admin/server/managed-records.ts）。
// 一年量下整类读要一两秒、回十几 MB，这里守“只组装这一页”和翻页、搜索、候选的口径。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { DEFAULT_PAGE_SIZE } from '../../core/shared/index.js';
import { customerSchema } from '../../sales/shared/index.js';
import { managementSchemas } from '../shared/index.js';
import { FlowService } from '../../flow/server/index.js';
import { OperationsService } from '../../operations/server/index.js';
import { basics } from '../../../tests/support/data-management-fixture.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { salesWrites } from '../../../tests/support/sales-writes.js';
import { receiveLines } from '../../../tests/support/receive-fixture.js';
import { must } from '../../../tests/support/read-result.js';

type Fixture = ReturnType<typeof basics>;
const ids = (records: readonly { record: { id: number } }[]) => records.map((r) => r.record.id);
const addCustomers = (f: Fixture, names: string[]) =>
  names.map((name) => salesWrites(f.store).createCustomer(customerSchema.parse({ name })).id);
/** 一张生产任务（只要能列出来、带单号） */
const addTask = (f: Fixture) =>
  new FlowService(f.store).save('task', { date: '2026-10-20', productId: f.product.id, quantity: '10', unit: '只', orderIds: [], notes: '' }, actor);

test('数据管理列表按页读：从新到旧，页码超出落到最后一页，条数是筛出来的和这个模块一共的；不给页码是全部', () => {
  const f = basics();
  try {
    const added = addCustomers(f, ['虚构客户甲', '虚构客户乙', '虚构客户丙', '虚构客户丁']);
    const first = f.service.list('customers', f.who, { page: 1, pageSize: 2 });
    assert.deepEqual(ids(first.records), [added[3], added[2]]);
    assert.deepEqual([first.filteredRecords, first.totalRecords, first.page, first.pageSize], [5, 5, 1, 2]);
    const last = f.service.list('customers', f.who, { page: 9, pageSize: 2 });
    assert.deepEqual([last.page, ids(last.records)], [3, [f.customer.id]]);
    // 编辑窗用的 input 和整类读给的一样
    const whole = f.service.list('customers', f.who);
    assert.equal(whole.records.length, 5);
    assert.equal(whole.page, undefined);
    assert.deepEqual(
      first.records[0].input,
      must(whole.records.find((r) => r.record.id === added[3]), '整类读里的这一条').input,
    );
  } finally {
    f.store.close();
  }
});

test('数据管理按单号或名称搜：不分大小写，筛出来的条数和这个模块一共的分开给', () => {
  const f = basics();
  try {
    addCustomers(f, ['ABC 虚构纸业', '虚构包装厂']);
    const found = f.service.list('customers', f.who, { q: 'abc', page: 1 });
    assert.deepEqual(found.records.map((r) => r.record.name), ['ABC 虚构纸业']);
    assert.deepEqual([found.filteredRecords, found.totalRecords], [1, 3]);
    // 订单按单号搜
    const orders = f.service.list('orders', f.who, { q: f.order.number.slice(-4), page: 1 });
    assert.deepEqual(ids(orders.records), [f.order.id]);
    assert.equal(f.service.list('orders', f.who, { q: '没有这个单号', page: 1 }).records.length, 0);
    // 单据按单号搜
    const tasks = [addTask(f), addTask(f), addTask(f)];
    const one = f.service.list('task', f.who, { q: tasks[1].number, page: 1 });
    assert.deepEqual(ids(one.records), [tasks[1].id]);
    assert.deepEqual([one.filteredRecords, one.totalRecords], [1, 3]);
  } finally {
    f.store.close();
  }
});

test('数据管理按页读只组装这一页：单据只按这一页的编号读，从新到旧', (t) => {
  const f = basics();
  try {
    const tasks = Array.from({ length: 6 }, () => addTask(f));
    const read = t.mock.method(FlowService.prototype, 'list');
    const paged = f.service.list('task', f.who, { page: 2, pageSize: 1 });
    assert.deepEqual(ids(paged.records), [tasks[4].id]);
    assert.deepEqual(read.mock.calls.map((c) => c.arguments[3]), [[tasks[4].id]], '只按这一页的编号组装单据');
  } finally {
    f.store.close();
  }
});

test('关联候选：不给编号按单号搜、从新到旧最多一页；给编号只读这几条，照给的先后，没有的跳过；只给本机管理员', () => {
  const f = basics();
  try {
    const tasks = Array.from({ length: DEFAULT_PAGE_SIZE + 2 }, () => addTask(f));
    const newest = f.service.refs('task', f.who, {});
    assert.equal(newest.records.length, DEFAULT_PAGE_SIZE);
    assert.equal(newest.records[0].id, must(tasks.at(-1), '最后一张').id);
    assert.ok(!('input' in newest.records[0]), '候选只给显示用的 record');
    const searched = f.service.refs('task', f.who, { q: tasks[0].number });
    assert.deepEqual(searched.records.map((r) => r.id), [tasks[0].id]);
    const chosen = f.service.refs('task', f.who, { ids: [tasks[1].id, 99999, tasks[0].id] });
    assert.deepEqual(chosen.records.map((r) => r.id), [tasks[1].id, tasks[0].id]);
    assert.throws(() => f.service.refs('task', actor, {}), /本机最高管理员/);
  } finally {
    f.store.close();
  }
});

test('到货单补上明细挂的采购单（编辑窗按它补读当前选着的采购明细）', () => {
  const f = basics();
  try {
    const ops = new OperationsService(f.store);
    const supplier = ops.saveSupplier({ name: '虚构供应商' }, actor),
      raw = ops.saveItem({ name: '虚构纸板', kind: 'raw', unit: '张' }, actor);
    const purchase = z
      .looseObject({ id: z.number(), lines: z.array(z.looseObject({ id: z.number() })) })
      .parse(ops.savePurchase({ supplierId: supplier.id, status: '已订货', orderDate: '2026-11-01', lines: [{ ...raw, stockItemId: raw.id, quantity: '100', unitPrice: '1', priceBasis: 'quantity' }] }, actor));
    receiveLines(f.store, purchase.id, { date: '2026-11-02', items: [{ lineId: purchase.lines[0].id, quantity: '10' }] }, actor);
    const listed = must(f.service.list('arrival', f.who, { page: 1 }).records[0], '到货单');
    assert.deepEqual(listed.record.purchaseIds, [purchase.id]);
  } finally {
    f.store.close();
  }
});

test('地址上的参数：页码是文字也认，关键字去掉前后空格；候选的编号写成“1,2”，重复的去掉，写错的拒收', () => {
  const list = managementSchemas.recordsQuery.parse({ module: 'orders', page: '2', q: ' ZX ' });
  assert.deepEqual([list.page, list.pageSize, list.q], [2, DEFAULT_PAGE_SIZE, 'ZX']);
  assert.deepEqual(managementSchemas.refsQuery.parse({ module: 'task', ids: '3,1,3' }).ids, [3, 1]);
  for (const bad of ['', 'a', '1,,2', '-1'])
    assert.throws(() => managementSchemas.refsQuery.parse({ module: 'task', ids: bad }), z.ZodError, '应拒收：' + bad);
});
