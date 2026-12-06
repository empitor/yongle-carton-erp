// 插座 flowForAdmin 的单据动作这一组（recordAdapters 的 managed）：数据管理命令的核对、撤销、取消，单据归档、只改说明
// （能改哪些栏目、哪些单据能改、交给说明编辑）。重写单据流转时靠这些测试判断插座有没有接对。只经出口拿插座值；虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowForAdmin } from '../../server/index.js';
import { documentsWorld } from './flow-for-overview-world.js';

/** 补名称的读法这一组用不到，回空的 */
const { managed } = flowForAdmin.recordAdapters({ supplierNames: () => new Map(), batchNumbers: () => new Map(), purchaseLines: () => new Map() });

function world() {
  const w = documentsWorld();
  const newDraft = (reference: string) =>
    w.f.flow.save('arrival', {
      date: '2026-10-28', supplierId: w.f.supplier.id, reference,
      lines: [{ stockId: w.f.raw.id, item: { name: w.f.raw.name, unit: '张' }, quantity: '4' }],
    }, w.f.actor);
  return { ...w, newDraft, version: (id: number) => w.f.flow.get(id).version };
}

test('核对（按预览摘要）、撤销已生效的、取消还没核对的：和单据页同一个服务', () => {
  const w = world();
  try {
    const { actions } = managed.arrival;
    const first = w.newDraft('虚构送货单-甲'),
      second = w.newDraft('虚构送货单-乙');
    const confirmed = actions.confirm(w.store, { id: first.id, version: first.version }, w.f.actor);
    assert.equal(confirmed.status, 'confirmed');
    const reversed = actions.reverse(w.store, { id: first.id, version: confirmed.version }, '虚构撤销', w.f.actor);
    assert.equal(reversed.status, 'reversed');
    const cancelled = actions.cancel(w.store, { id: second.id, version: second.version }, '虚构取消', w.f.actor);
    assert.equal(cancelled.status, 'cancelled');
  } finally {
    w.store.close();
  }
});

test('归档：已生效的办成，还没核对的逐条说不能归档；归档的默认不读', () => {
  const w = world();
  try {
    const result = managed.arrival.archive(w.store, {
      action: 'archive',
      items: [{ id: w.arrived.id, version: w.version(w.arrived.id) }, { id: w.draft.id, version: w.version(w.draft.id) }],
    }, w.f.actor);
    assert.deepEqual(result.results.map((r) => [r.id, r.success]), [[w.arrived.id, true], [w.draft.id, false]]);
    assert.match(result.results[1].message, /还没核对的单据不能归档/);
    assert.equal(managed.arrival.read(w.store, false).some((d) => d.id === w.arrived.id), false);
  } finally {
    w.store.close();
  }
});

test('只改说明：能改的栏目；待核对的和生产任务照常改；已生效的只改说明走说明编辑，改了明细说用更正；已撤销的不能再改', () => {
  const w = world();
  try {
    const { info } = managed.arrival;
    assert.deepEqual([...info.fields].sort(), ['actualTime', 'notes']);
    assert.deepEqual([...managed.delivery.info.fields].sort(), ['actualTime', 'address', 'contact', 'notes', 'phone']);
    assert.deepEqual([...managed.production.info.fields].sort(), ['notes', 'operator']);
    assert.deepEqual(managed.task.info.fields, []);
    assert.equal(info.only(w.store, w.draft.id, ['lines']), false, '待核对的照常改');
    assert.equal(managed.task.info.only(w.store, w.task.id, ['quantity']), false, '生产任务照常改');
    assert.equal(info.only(w.store, w.arrived.id, ['notes']), true);
    assert.throws(() => info.only(w.store, w.arrived.id, ['lines']), /改数量请用“更正/);
    assert.throws(() => info.only(w.store, w.undone.id, ['notes']), /已撤销、已取消、已被更正替代的单据不能再改/);
    const changed = info.save(w.store, w.arrived.id, { expectedVersion: w.version(w.arrived.id), notes: '虚构说明' }, w.f.actor);
    assert.deepEqual([changed.changed, changed.notes], [true, '虚构说明']);
    const same = info.save(w.store, w.arrived.id, { expectedVersion: changed.version, notes: '虚构说明' }, w.f.actor);
    assert.equal(same.changed, false);
  } finally {
    w.store.close();
  }
});
