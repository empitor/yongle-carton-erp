// 插座 flowForAdmin 的数据管理页这一组：四种单据的记录适配（recordAdapters 的 managed）——按种类读并补上关联的名称
// （单据上记了的用记的，没记的按采购库存现在的供应商名补，订货单号、采购明细在哪张采购单上也从采购库存取；原件文件名单据流转自己查）、
// 选中的几张是单据本身、目录按单号、按往来单位和单据上记的名称搜、存、编辑窗内容、审计挂的表。重写单据流转时靠这些测试判断插座有没有接对。
// 只经出口拿插座值；真实单据服务（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { flowForAdmin, flowForImport } from '../../server/index.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../../tests/support/receive-fixture.js';
import { documentsWorld } from './flow-for-overview-world.js';

const { managed } = flowForAdmin.recordAdapters;

test('read：按种类读、补名称——记了的用记的，没记的按现在的档案补；pick 是单据本身；目录按单号', () => {
  const w = documentsWorld();
  try {
    const { arrival } = managed;
    const supplier = w.f.ops.suppliers(true, [w.f.supplier.id])[0];
    w.f.ops.saveSupplier({ ...supplier, name: '虚构现名供应商' }, w.f.actor, supplier.id);
    const [draft] = arrival.read(w.store, false, [w.draft.id]);
    assert.equal(draft.supplierName, '虚构现名供应商', '待核对的没记供应商名，按现在的档案补');
    const [arrived] = arrival.read(w.store, false, [w.arrived.id]);
    assert.equal(arrived.supplierName, w.f.supplier.name, '核对时记下的名字');
    assert.deepEqual(arrival.read(w.store, true).map((d) => d.id).sort(), [w.arrived.id, w.undone.id, w.draft.id].sort());
    const [picked] = arrival.pick(w.store, [w.draft.id]);
    assert.deepEqual([picked.id, picked.supplierName], [w.draft.id, undefined], '选中的那几张不补名称');
    const input = arrival.input(picked);
    assert.equal(input.lines.length, 1);
    assert.equal(arrival.parse({ ...input }).supplierId, w.f.supplier.id);
    assert.deepEqual(
      arrival.index(w.store).map((r) => [r.id, r.label]).sort(),
      [w.arrived, w.undone, w.draft].map((d) => [d.id, d.number]).sort(),
    );
    const [task] = managed.task.read(w.store, false, [w.task.id]);
    assert.equal(task.productName, w.f.product.name);
    assert.equal(managed.production.read(w.store, false).length, 1);
    assert.equal(managed.delivery.input(managed.delivery.pick(w.store, [w.sent.id])[0]).customerId, w.f.customer.id);
  } finally {
    w.store.close();
  }
});

test('挂采购明细的到货单补订货单号、明细所在的采购单（从采购库存取）', () => {
  const f = flowFixture();
  try {
    const p = orderedPurchase(f, actor, ['1000']);
    const { arrival: received } = p.receive('400', '虚构送货单-01');
    const [read] = managed.arrival.read(f.store, false, [received.id]);
    assert.deepEqual([read.orderBatchNumber, read.purchaseIds], [p.batch().number, [p.purchase.id]]);
  } finally {
    f.store.close();
  }
});

test('到货单补原件文件名（编辑窗显示文件名，不露内部编号）', () => {
  const w = documentsWorld();
  try {
    const sourceId = randomUUID();
    const bytes = new Uint8Array([1, 2, 3]);
    flowForImport.insertSource(w.store, {
      id: sourceId, kind: 'arrival', fileName: '虚构送货单.png', hash: createHash('sha256').update(bytes).digest('hex'), format: 'png', bytes,
      document: { result: null, kind: 'arrival' }, actor: w.f.actor,
    });
    const saved = managed.arrival.save(w.store, { actor: w.f.actor }, undefined, {
      date: '2026-10-28', supplierId: w.f.supplier.id, reference: '虚构识别', sourceId,
      lines: [{ stockId: w.f.raw.id, item: { name: w.f.raw.name, unit: '张' }, quantity: '2' }],
    }, {});
    assert.equal(managed.arrival.read(w.store, false, [saved.id])[0].sourceFileName, '虚构送货单.png');
  } finally {
    w.store.close();
  }
});

test('搜索：到货单按供应商、送货单按客户（现在的名称）找，单据上记的名称也找；生产任务没有往来单位', () => {
  const w = documentsWorld();
  try {
    const none = new Set<number>();
    assert.ok(managed.arrival.byParty?.(w.store, { customers: none, suppliers: new Set([w.f.supplier.id]) }, []).includes(w.arrived.id));
    assert.deepEqual(managed.delivery.byParty?.(w.store, { customers: new Set([w.f.customer.id]), suppliers: none }, []), [w.sent.id]);
    assert.deepEqual(managed.delivery.storedNames?.(w.store, '虚构'), [w.sent.id]);
    assert.deepEqual(managed.arrival.storedNames?.(w.store, '没有这家'), []);
    assert.equal(managed.task.byParty, undefined);
  } finally {
    w.store.close();
  }
});

test('save：新建、改走单据保存（生产任务保存即下达）；审计挂 flow_<种类>；录入结构按种类', () => {
  const w = documentsWorld();
  try {
    const how = { actor: w.f.actor };
    const task = managed.task.save(w.store, how, undefined, { date: '2026-10-28', productId: w.f.product.id, quantity: '10', unit: '只', orderIds: [] }, {});
    assert.deepEqual([task.kind, task.status], ['task', 'confirmed']);
    const input = managed.task.input(task);
    const changed = managed.task.save(w.store, how, task.id, { ...input, quantity: '12', version: task.version }, { quantity: '12' });
    assert.equal(changed.id, task.id);
    assert.deepEqual([managed.arrival.auditEntity, managed.task.auditEntity], ['flow_arrival', 'flow_task']);
    assert.notEqual(managed.arrival.inputSchema, managed.delivery.inputSchema);
  } finally {
    w.store.close();
  }
});
