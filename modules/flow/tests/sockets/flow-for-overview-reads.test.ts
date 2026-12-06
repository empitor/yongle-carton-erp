// 插座 flowForOverview 的验收测试：经营概况的金额、工作台的张数、单据关联这一组（插座在 modules/flow/server/sockets/flow-for-overview.ts）。
// 只经出口拿插座值；真实单据服务到货、安排生产、完工、送货、撤销（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForOverview as reads } from '../../server/index.js';
import { documentsWorld } from './flow-for-overview-world.js';

test('数张数、算金额：已生效的才算', () => {
  const w = documentsWorld();
  const day = w.f.flow.get(w.arrived.id).date;
  assert.equal(reads.countConfirmed(w.store, 'arrival', day, false), 1);
  assert.equal(reads.countConfirmed(w.store, 'task', day, true), 1, '安排生产即下达，算已生效');
  assert.equal(reads.countConfirmed(w.store, 'delivery', '2000-01-01', true), 0);
  const facts = reads.confirmedFacts(w.store, 'delivery', {});
  assert.deepEqual(facts.map((d) => [d.id, d.number]), [[w.sent.id, w.sent.number]]);
  assert.ok('cents' in facts[0].value || 'lacking' in facts[0].value);
});

test('关联：单据引用的记录、引用这些记录的单据、有关的单据、订单挂的任务和送货单', () => {
  const w = documentsWorld();
  const links = reads.parentLinks(w.store, w.sent.id);
  assert.ok(links.some((l) => l.order_id === w.f.order.id), '引用订单');
  assert.ok(links.some((l) => l.customer_id === w.f.customer.id), '引用客户');
  assert.deepEqual(reads.referencingDocuments(w.store, 'delivery', 'order_id', [w.f.order.id]), [w.sent.id]);
  assert.deepEqual(reads.referencingDocuments(w.store, 'production', 'task_id', [w.task.id]), [w.made.id]);
  const related = reads.relatedDocumentIds(w.store, { orderIds: [w.f.order.id], purchaseIds: [] });
  assert.deepEqual([...related].sort((a, b) => a - b), [w.task.id, w.made.id, w.sent.id]);
  const [documents, none] = reads.orderDocuments(w.store, [w.f.order.id, 999]);
  assert.deepEqual([documents.tasks.map((t) => t.id), documents.deliveries.map((d) => d.id)], [[w.task.id], [w.sent.id]]);
  assert.deepEqual(none, { tasks: [], deliveries: [] });
});
