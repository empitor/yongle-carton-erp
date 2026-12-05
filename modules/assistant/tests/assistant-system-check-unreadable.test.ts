// 体检（system.check）报内容读不出来的记录（已知问题第 3 条续）：列表和汇总里略过的单据（含出库时间写坏的送货单）、
// 采购明细、库存品、订货单的到货安排，财务同步不了的单据另报、同一张只报一次；报种类和单号，不带内部编号。
// 各主人逐条现读库：没打开过页面（重启后）也报得出，在库里改好了就不再报。内存库、虚构数据。
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { financeForAssistant } from '../../finance/server/index.js';
import { systemCheck } from '../server/tools/system.js';
import { systemDeps } from '../../../tests/support/assistant-fixture.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { startTestApp } from '../../../tests/support/http-fixture.js';
import { orderedPurchase } from '../../../tests/support/receive-fixture.js';

/** 两张已出库的送货单、一张生产任务、一张已订货的采购单（建了订货单） */
function scene(t: TestContext) {
  t.mock.method(console, 'error', () => {});
  const f = flowFixture(clerk);
  t.after(() => f.store.close());
  f.stockIn('50');
  const order = f.order(20),
    line = { orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '5' };
  const shipped = f.confirm('delivery', { customerId: f.customer.id, lines: [line] });
  f.confirm('delivery', { customerId: f.customer.id, lines: [line] });
  assert.ok(shipped.shippedAt, '确认送货单就记了出库时间');
  const task = f.task({ productId: f.product.id, quantity: '100', unit: '只', plannedDate: '2026-11-01' }),
    p = orderedPurchase(f, clerk);
  const run = (sql: string, ...args: number[]) => void f.store.db.prepare(sql).run(...args);
  return { f, shipped, task, purchase: p.purchase, batch: p.batch(), run, deps: systemDeps(f.store) };
}

/** 体检里报读不出来的记录的那一句 */
const said = (label: string) => label + '读不出来，列表和汇总里先略过了，请联系维护人员在库里改好';
const unreadableSaid = (problems: string[]) => problems.filter((p) => p.endsWith('请联系维护人员在库里改好'));

test('塞一张坏的生产任务、打开今日，体检报出它；在库里改好后不再报', async (t) => {
  const s = scene(t),
    db = s.f.store.db;
  const clean = systemCheck(s.deps).problems,
    original = z.object({ document: z.string() }).parse(db.prepare('SELECT document FROM flow_documents WHERE id=?').get(s.task.id));
  s.run("UPDATE flow_documents SET document=json_set(document,'$.bogus',1) WHERE id=?", s.task.id);
  const app = await startTestApp(s.f.store);
  t.after(() => app.close());
  assert.equal((await fetch(app.api + '/business/today')).status, 200);
  const broken = systemCheck(s.deps);
  assert.deepEqual([unreadableSaid(broken.problems), broken.unreadable], [[said(`生产任务 ${s.task.number} 的内容`)], 1]);
  db.prepare('UPDATE flow_documents SET document=? WHERE id=?').run(original.document, s.task.id);
  const fixed = systemCheck(s.deps);
  assert.deepEqual([fixed.problems, fixed.unreadable], [clean, 0]);
});

test('没打开过页面（重启后）也报得出各种坏记录，出库时间写坏的送货单也算；财务也读不出来的同一张只报一次', (t) => {
  const s = scene(t);
  s.run("UPDATE flow_documents SET document=json_set(document,'$.shippedAt','虚构的坏时间') WHERE id=?", s.shipped.id);
  s.run("UPDATE purchase_lines SET document=json_set(document,'$.bogus',1) WHERE purchase_id=?", s.purchase.id);
  s.run("UPDATE stock_items SET document=json_set(document,'$.bogus',1) WHERE id=?", s.f.raw.id);
  s.run(`UPDATE order_batches SET schedule='[{"bogus":1}]' WHERE id=?`, s.batch.id);
  assert.deepEqual(financeForAssistant.unreadableSources(s.f.store.db), [`送货单 ${s.shipped.number} 的内容`]);
  const check = systemCheck(s.deps);
  const labels = [
    `送货单 ${s.shipped.number} 的内容`, `采购单 ${s.purchase.number} 的第 1 行明细`,
    `库存品 ${s.f.raw.name} 的内容`, `订货单 ${s.batch.number} 的到货安排`,
  ];
  assert.deepEqual([unreadableSaid(check.problems), check.unreadable], [labels.map(said), labels.length]);
});
