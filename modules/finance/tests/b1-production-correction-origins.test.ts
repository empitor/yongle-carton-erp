// 完工更正产生的冲回流水，在财务成本溯源（modules/finance/server/costing/costing-origins.ts）里找得到原完工入库和原领料单据。
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { one, type Actor } from '../../core/server/index.js';
import { documentCorrections } from '../../flow/server/index.js';
import { originsOf } from '../server/costing/costing-origins.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { businessFixture } from '../../../tests/support/flow-fixture.js';
import { must } from '../../../tests/support/read-result.js';
import { ofKind } from '../../../tests/support/receive-fixture.js';
import { rows } from '../../../tests/support/table-rows.js';

const superUser = (): Actor =>
  pageActor({ id: 'flow-super', name: '虚构超管', role: 'super_admin', permissions: ['business:edit'], superAdminMode: true, superAdminUntil: Date.now() + 3600000 });

test('完工更正后的成品与纸板冲回流水，成本溯源找得到原完工和原领料', (t) => {
  const f = businessFixture();
  t.after(() => f.store.close());
  f.arrival('100');
  const task = f.task('1000');
  const done = f.confirm('production', {
    taskId: task.id,
    productId: f.product.id,
    finishedStockId: f.finished.id,
    goodQuantity: '1000',
    operator: '虚构员工',
    materials: [{ stockId: f.raw.id, issued: '100', returned: '0' }],
  });
  const delivery = f.flow.save(
    'delivery',
    { date: '2026-10-28', plannedDate: '2026-10-28', customerId: f.customer.id, lines: [{ orderId: f.order.id, orderLineId: f.order.lines[0].id, stockId: f.finished.id, quantity: '800' }] },
    f.actor,
  );
  f.base.check(delivery, { shipDate: '2026-10-28' }, f.actor);

  const who = superUser();
  const input = { expectedVersion: f.flow.get(done.id).version, reason: '虚构：登记多了', goodQuantity: '900', materials: [{ index: 0, issued: '90' }] };
  const plan = documentCorrections.planCorrection(f.store, done.id, input, who);
  const result = ofKind(documentCorrections.correctDocument(f.store, done.id, { ...input, previewDigest: plan.previewDigest, requestId: randomUUID() }, who), 'production');

  const movement = rows.stock_movements.pick({ id: true, item_id: true, delta_units: true, source_id: true, date: true });
  const row = (id: string) => must(one(f.store.db, movement, 'SELECT id,item_id,delta_units,source_id,date FROM stock_movements WHERE id=?', id), '流水 ' + id);
  const reversals = result.movements.reversal.map(row);
  const finishedBack = reversals.find((m) => m.item_id === f.finished.id),
    rawBack = reversals.find((m) => m.item_id === f.raw.id);
  assert.ok(finishedBack && rawBack);
  const asReversal = (m: typeof finishedBack, kind: 'finished' | 'raw') => ({
    id: m.id, stockId: m.item_id, quantity: m.delta_units, sourceId: m.source_id, date: m.date, kind,
  });
  const origins = originsOf(f.store.db, [asReversal(finishedBack, 'finished'), asReversal(rawBack, 'raw')], '2026-10-01');
  assert.deepEqual(must(origins.get(finishedBack.id), '成品冲回找到的原完工入库').origin, { same: true });
  const found = must(origins.get(rawBack.id), '纸板冲回找到的原单据');
  assert.equal(found.kind === 'reversal' && found.origin?.same, true);
});
