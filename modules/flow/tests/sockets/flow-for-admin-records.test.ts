// 插座 flowForAdmin 的助手 records.* 这一组：四种单据的记录适配（recordAdapters 的 records）——到货按到货记录读（已归档的按单据读）、
// 单据补上关联的客户、按界面叫法和人说的旧叫法筛状态、链接、助手确认的保存（新的完工单只走登记完工）；
// 另有流水来源单据上的客户、供应商（documentParties），全站记录种类和中文名（recordKinds、recordNames）。只经出口拿插座值；
// 真实单据服务（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForAdmin } from '../../server/index.js';
import { documentsWorld } from './flow-for-overview-world.js';

const { managed, records } = flowForAdmin.recordAdapters({ supplierNames: () => new Map(), batchNumbers: () => new Map(), purchaseLines: () => new Map() });
/** 通用的判断：状态没对上、待办和日期范围交给通用的 */
const base = { status: false, pending: null, inView: null };

test('到货：按到货记录读，按到货单编号只组装这几张；已归档的不在到货记录里，含归档按编号读时按单据补上', () => {
  const w = documentsWorld();
  try {
    const { arrivals } = records;
    assert.ok(arrivals.rows(w.store, false).some((r) => r.id === w.arrived.id));
    assert.deepEqual(arrivals.rows(w.store, false, [w.arrived.id]).map((r) => r.id), [w.arrived.id]);
    managed.arrival.archive(w.store, { action: 'archive', items: [{ id: w.arrived.id, version: w.f.flow.get(w.arrived.id).version }] }, w.f.actor);
    assert.deepEqual(arrivals.rows(w.store, false, [w.arrived.id]), []);
    assert.deepEqual(arrivals.rows(w.store, true, [w.arrived.id]).map((r) => r.id), [w.arrived.id]);
    assert.equal(arrivals.link({ id: w.arrived.id }), '#warehouse?arrivals=1&doc=' + w.arrived.id);
  } finally {
    w.store.close();
  }
});

test('单据补上关联的客户（送货单的、挂的订单的）；状态按界面叫法比，人说的旧叫法按存的状态认，没给状态用通用的', () => {
  const w = documentsWorld();
  try {
    const [task] = records.production_tasks.rows(w.store, true, [w.task.id]);
    assert.deepEqual(task.customerIds, [w.f.customer.id]);
    assert.deepEqual(records.deliveries.rows(w.store, false).map((d) => [d.id, d.customerIds]), [[w.sent.id, [w.f.customer.id]]]);
    assert.equal(records.production_tasks.specific(task, { status: '生产中' }, base).status, true);
    assert.equal(records.production_tasks.specific(task, { status: '已完工' }, base).status, false);
    assert.deepEqual(records.production_tasks.specific(task, {}, base), base);
    const [arrived] = records.arrivals.rows(w.store, false, [w.arrived.id]);
    assert.equal(records.arrivals.specific(arrived, { status: '已确认收货' }, base).status, true, '旧叫法');
    assert.equal(records.arrivals.specific(arrived, { status: '已入库' }, base).status, true);
    const [made] = records.production_records.rows(w.store, false);
    assert.equal(records.production_records.specific(made, { status: '已撤销' }, base).status, false);
    assert.equal(records.production_tasks.link({ id: w.task.id }), '#production?doc=' + w.task.id);
  } finally {
    w.store.close();
  }
});

test('助手确认的保存：生产任务保存即下达；新的完工单只走登记完工；卡片提醒、关联档案怎么填、改已有的走数据管理命令', () => {
  const w = documentsWorld();
  try {
    const task = records.production_tasks.save(w.store, undefined, { date: '2026-10-28', productId: w.f.product.id, quantity: '5', unit: '只', orderIds: [] }, { actor: w.f.actor });
    assert.equal(task.status, 'confirmed');
    assert.throws(() => records.production_records.save(w.store, undefined, {}, { actor: w.f.actor }), /登记完工用 flow\.propose_production_completion/);
    for (const r of [records.arrivals, records.production_tasks, records.production_records, records.deliveries]) {
      assert.equal(r.managedUpdate, true);
      assert.ok(r.warnings.length > 0 && r.page.startsWith('#'));
    }
    assert.deepEqual([records.arrivals.record, records.deliveries.name], ['arrival', '送货']);
    assert.match(records.production_records.dependencies?.taskId ?? '', /production_tasks/);
    assert.match(records.deliveries.link({ id: w.sent.id, archived: true }), /archived=1/);
  } finally {
    w.store.close();
  }
});

test('documentParties：流水来源单据上的客户（送货单）、供应商（到货单），别的单据两样都没有', () => {
  const w = documentsWorld();
  try {
    const parties = flowForAdmin.documentParties(w.store, [w.sent.id, w.arrived.id, w.task.id]);
    assert.deepEqual(parties.get(w.sent.id), { customerId: w.f.customer.id, supplierId: undefined });
    assert.deepEqual(parties.get(w.arrived.id), { customerId: undefined, supplierId: w.f.supplier.id });
    assert.deepEqual(parties.get(w.task.id), { customerId: undefined, supplierId: undefined });
    assert.equal(flowForAdmin.documentParties(w.store, []).size, 0);
  } finally {
    w.store.close();
  }
});

test('全站记录种类档案在前、四种单据在后，每种都有中文名', () => {
  const { recordKinds, recordNames } = flowForAdmin;
  assert.equal(recordKinds[0], 'customers');
  assert.deepEqual(recordKinds.slice(-4), ['arrival', 'task', 'production', 'delivery']);
  assert.ok(recordKinds.every((kind) => recordNames[kind]));
  assert.equal(recordNames.orders, '订单');
  assert.equal(recordNames.delivery, '送货单');
});
