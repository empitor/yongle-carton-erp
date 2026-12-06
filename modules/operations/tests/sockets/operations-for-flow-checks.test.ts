// 插座 operationsForFlow 的验收测试：体检用的流水合计和结余核对这一组（插座在 modules/operations/server/sockets/operations-for-flow.ts）。
// 只经出口拿插座值；真实单据服务到货、撤销到货（虚构数据、内存库），改坏一笔流水模拟结余对不上。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { operationsForFlow as reads } from '../../server/index.js';
import { businessFixture } from '../../../../tests/support/flow-fixture.js';
import { businessChanges } from '../../../../tests/support/business-changes-fixture.js';
import { must } from '../../../../tests/support/read-result.js';

/** 纸板到货 100 张；又到货 30 张后撤销 */
function world() {
  const f = businessFixture();
  const kept = f.arrival('100');
  const undone = f.arrival('30');
  f.flow.reverse(undone.id, { version: f.flow.get(undone.id).version, reason: '虚构撤销', acknowledged: true }, f.actor);
  return { f, db: f.store.db, kept: String(kept.id), undone: String(undone.id) };
}

test('按来源合计：这几张单据名下按单据和库存品合计；这几种来源下挂了编号的全部合计', () => {
  const w = world();
  const name = w.f.raw.name;
  assert.deepEqual(reads.sourceMovementTotals(w.db, { kinds: ['flow_arrival', 'flow_reversal'], ids: [w.undone] }), [
    { sourceId: w.undone, name, unit: '张', units: 0, count: 2 },
  ]);
  assert.deepEqual(reads.sourceMovementTotals(w.db, { kinds: [], ids: [w.undone] }), []);
  assert.deepEqual(reads.kindMovementTotals(w.db, ['flow_reversal']), [{ sourceId: w.undone, name, unit: '张', units: -30000, count: 1 }]);
  assert.deepEqual(reads.kindMovementTotals(w.db, []), []);
});

test('挂在已不存在的单据上的流水：编号不在 ids 里的按库存品合计', () => {
  const w = world();
  assert.deepEqual(reads.orphanMovementTotals(w.db, { kinds: ['flow_arrival'], ids: [w.kept, w.undone] }), []);
  assert.deepEqual(reads.orphanMovementTotals(w.db, { kinds: ['flow_arrival'], ids: [w.kept] }), [
    { name: w.f.raw.name, unit: '张', units: 30000, count: 1 },
  ]);
  assert.deepEqual(reads.orphanMovementTotals(w.db, { kinds: [], ids: [] }), []);
});

test('结余核对：逐笔重算对得上的不报；改坏一笔的报对不上的笔数、合计和最后记的结余', () => {
  const w = world();
  assert.deepEqual(reads.ledgerMismatches(w.db), []);
  const first = must(reads.sourceMovements(w.db, { kinds: ['flow_arrival'], ids: [w.kept] })[0], '到货流水');
  businessChanges(w.f.store).reviseMovement(first.id, { delta_units: 90000 });
  const [wrong] = reads.ledgerMismatches(w.db);
  assert.deepEqual([wrong.name, wrong.unit, wrong.units, wrong.recorded], [w.f.raw.name, '张', 90000, 100000]);
  assert.ok(wrong.wrong >= 1);
});
