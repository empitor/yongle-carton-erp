// 插座 flowForAdmin 的单据动作这一组：数据管理命令的核对、撤销、取消，单据归档、只改说明。
// 重写单据流转时靠这些测试判断插座有没有接对。只经出口拿插座值；全部是虚构数据、内存库。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { flowForAdmin } from '../../server/index.js';
import { clerk, flowFixture } from '../../../../tests/support/flow-fixture.js';

function world() {
  const f = flowFixture();
  const draft = (reference: string) => f.draft('arrival', {
    supplierId: f.supplier.id,
    reference,
    lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '4' }],
  });
  return { f, draft, docs: flowForAdmin.documents(f.store) };
}

test('预览后核对、按编号读，撤销已生效的，取消还没核对的', () => {
  const { draft, docs } = world();
  const first = draft('虚构送货单-甲'), second = draft('虚构送货单-乙');
  const preview = docs.preview(first.id, clerk);
  const confirmed = docs.confirm(first.id, { previewDigest: preview.previewDigest, requestId: randomUUID(), acknowledged: true }, clerk);
  assert.deepEqual([confirmed.status, docs.get(first.id).status], ['confirmed', 'confirmed']);
  const reversed = docs.reverse(first.id, { version: confirmed.version, reason: '虚构撤销', acknowledged: true }, clerk);
  assert.equal(reversed.status, 'reversed');
  const cancelled = docs.cancel(second.id, { version: docs.get(second.id).version, reason: '虚构取消', acknowledged: true }, clerk);
  assert.equal(cancelled.status, 'cancelled');
});

test('归档：已生效的办成，还没核对的逐条说不能归档', () => {
  const { f, draft, docs } = world();
  const done = f.arrive('虚构送货单-丙', '5'), pending = draft('虚构送货单-丁');
  const result = flowForAdmin.archiveFlowDocuments(f.store, {
    action: 'archive',
    items: [{ id: done.id, version: docs.get(done.id).version }, { id: pending.id, version: docs.get(pending.id).version }],
  }, clerk);
  assert.deepEqual(result.results.map((r) => [r.id, r.success]), [[done.id, true], [pending.id, false]]);
  assert.match(result.results[1].message, /还没核对的单据不能归档/);
});

test('只改说明：改了的 changed 是 true，照原样再交一次是 false', () => {
  const { f, docs } = world();
  const done = f.arrive('虚构送货单-戊', '5');
  const changed = flowForAdmin.updateDocumentInfo(f.store, done.id, { expectedVersion: docs.get(done.id).version, notes: '虚构说明' }, clerk);
  assert.deepEqual([changed.changed, changed.notes], [true, '虚构说明']);
  const same = flowForAdmin.updateDocumentInfo(f.store, done.id, { expectedVersion: changed.version, notes: '虚构说明' }, clerk);
  assert.equal(same.changed, false);
});
