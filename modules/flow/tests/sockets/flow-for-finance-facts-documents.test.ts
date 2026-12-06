// 插座 flowForFinanceFacts 的验收测试：单据表头、原文、改过的单据、采购退货这一组（插座在 modules/flow/server/sockets/flow-for-finance-facts.ts）。
// 只经出口拿插座值；真实单据服务到货、安排生产、完工、送货、撤销、退货（虚构数据、内存库）。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { registries } from '../../../core/server/index.js';
import { flowActions, flowForFinanceFacts as reads } from '../../server/index.js';
import { flowFixture } from '../../../../tests/support/flow-fixture.js';
import { actor } from '../../../../tests/support/actor-fixture.js';
import { must } from '../../../../tests/support/read-result.js';
import { documentsWorld } from './flow-for-overview-world.js';

test('表头和原文：按种类、状态圈，给了编号只看这几张；按编号原文找', () => {
  const w = documentsWorld();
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

test('游标以后改过的单据；没装记号的连接答不上', () => {
  const w = documentsWorld();
  const cursor = must(registries.changeTrail.cursor(w.db), '改动游标');
  assert.deepEqual(reads.changedDocuments(w.db, cursor), []);
  w.f.flow.save('arrival', { ...w.f.flow.get(w.draft.id), notes: '虚构：改了备注', version: w.draft.version }, w.f.actor, w.draft.id);
  assert.deepEqual(reads.changedDocuments(w.db, cursor), [String(w.draft.id)]);
  assert.equal(reads.changedDocuments(new DatabaseSync(':memory:'), 0), null);
});

test('采购退货：按编号或到货单圈、有没有已生效的退货、退货行', () => {
  const f = flowFixture();
  const arrived = f.arrive('虚构送货单-退', '10');
  assert.equal(reads.hasConfirmedReturn(f.store.db, arrived.id), false);
  const made = new flowActions.PurchaseReturns(f.store).create(actor, {
    arrivalId: arrived.id, date: '2026-10-28', reason: '虚构质量问题', requestId: randomUUID(), lines: [{ lineIndex: 0, quantity: '3' }],
  });
  const [row] = reads.returnRows(f.store.db, 'arrivalId', [arrived.id]);
  assert.deepEqual([row.arrivalId, row.status, row.number], [arrived.id, 'confirmed', made.number]);
  assert.deepEqual(reads.returnRows(f.store.db, 'id', [row.id], 'reversed'), []);
  assert.equal(reads.hasConfirmedReturn(f.store.db, arrived.id), true);
  assert.deepEqual(reads.readReturnLines(row), [{ lineIndex: 0, quantity: '3' }]);
});
