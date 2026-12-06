// 插座 flowReads 的验收测试：单据表头、原文、关联、版本号这一组（插座在 modules/flow/server/sockets/flow-reads.ts）。
// 只经出口拿插座值；真实单据服务到货、安排生产、完工、送货、撤销（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registries } from '../../../core/server/index.js';
import { flowReads as reads } from '../../server/index.js';
import { businessFixture } from '../../../../tests/support/flow-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

/** 纸板到货 100 张（已生效）；又到货 30 张后撤销；任务 50 只、完工 20 只；送 5 只（已出库）；一张还没核对的到货单 */
function world() {
  const f = businessFixture();
  const arrived = f.arrival('100');
  const undone = f.arrival('30');
  f.flow.reverse(undone.id, { version: f.flow.get(undone.id).version, reason: '虚构撤销', acknowledged: true }, f.actor);
  const task = f.task('50');
  const made = f.production(task.id, '20');
  const sent = f.confirm('delivery', {
    customerId: f.customer.id,
    lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity: '5' }],
  });
  const draft = f.flow.save('arrival', {
    date: '2026-10-27', supplierId: f.supplier.id, reference: '虚构待核对',
    lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '1' }],
  }, f.actor);
  return { f, db: f.store.db, store: f.store, arrived, undone, task, made, sent, draft };
}

test('表头和原文：按种类、状态圈，给了编号只看这几张；按编号原文找', () => {
  const w = world();
  const heads = reads.documentHeads(w.db, ['arrival'], ['confirmed', 'reversed']);
  assert.deepEqual(heads.map((h) => [h.id, h.status]), [[String(w.arrived.id), 'confirmed'], [String(w.undone.id), 'reversed']]);
  assert.deepEqual(reads.documentHeads(w.db, ['arrival'], ['confirmed'], [String(w.undone.id)]), []);
  const [text] = reads.documentTexts(w.db, [{ kind: 'delivery', id: String(w.sent.id) }], ['confirmed']);
  assert.equal(text.number, w.sent.number);
  assert.match(text.text, new RegExp(String(w.f.order.id)));
  const found = reads.documentsByIds(w.db, [String(w.made.id), '999']);
  assert.deepEqual(found.map((d) => [d.requestedId, d.kind]), [[String(w.made.id), 'production']]);
  assert.deepEqual(reads.reversedArrivalLinks(w.db), [{ id: String(w.undone.id), replacedBy: null }]);
  assert.deepEqual(reads.reversedArrivalLinks(w.db, { ids: [String(w.arrived.id)] }), []);
});

test('数张数、算金额：已生效的才算；版本号和单号；还没核对的有版本号', () => {
  const w = world();
  const day = w.f.flow.get(w.arrived.id).date;
  assert.equal(reads.countConfirmed(w.store, 'arrival', day, false), 1);
  assert.equal(reads.countConfirmed(w.store, 'task', day, true), 1, '安排生产即下达，算已生效');
  assert.equal(reads.countConfirmed(w.store, 'delivery', '2000-01-01', true), 0);
  const facts = reads.confirmedFacts(w.store, 'delivery', {});
  assert.deepEqual(facts.map((d) => [d.id, d.number]), [[w.sent.id, w.sent.number]]);
  assert.ok('cents' in facts[0].value || 'lacking' in facts[0].value);
  const versions = reads.documentVersions(w.store, 'arrival');
  assert.deepEqual(versions.map((v) => v.id), [w.arrived.id, w.undone.id, w.draft.id]);
  assert.equal(must(versions.find((v) => v.id === w.draft.id), '待核对').version, w.draft.version);
  assert.equal(reads.documentVersions(w.store).length, 6);
});

test('关联：单据引用的记录、引用这些记录的单据、有关的单据、订单挂的任务和送货单、按往来单位名找', () => {
  const w = world();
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
  assert.deepEqual(reads.documentsByPartyName(w.store, 'delivery', '虚构'), [w.sent.id]);
  assert.deepEqual(reads.documentsByPartyName(w.store, 'arrival', '没有这家'), []);
});

test('到货单的单号、状态和锁；游标以后改过的单据；没装记号的连接答不上', () => {
  const w = world();
  const heads = reads.arrivalHeads(w.store, [w.arrived.id, w.draft.id, 999]);
  assert.deepEqual(must(heads.get(w.arrived.id), '已生效').locked, true);
  assert.deepEqual(must(heads.get(w.draft.id), '待核对').locked, false);
  assert.equal(heads.has(999), false);
  const cursor = must(registries.changeTrail.cursor(w.db), '改动游标');
  assert.deepEqual(reads.changedDocuments(w.db, cursor), []);
  w.f.flow.save('arrival', { ...w.f.flow.get(w.draft.id), notes: '虚构：改了备注', version: w.draft.version }, w.f.actor, w.draft.id);
  assert.deepEqual(reads.changedDocuments(w.db, cursor), [String(w.draft.id)]);
  assert.equal(reads.changedDocuments(new DatabaseSync(':memory:'), 0), null);
});
