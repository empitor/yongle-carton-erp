// 仓库台账按天看、助手的今日概览、采购单的关联面板（modules/flow/server/daily.ts，modules/overview/server/workbench.ts 的 buildWorkbench、
// related-business.ts）：日历计数在 SQL 里分组，当天的记录按日期圈出编号再组装，不先读这种单据的全部表头；
// 历史单据从 30 张涨到 300 张，发出的语句和读出的行数都不变。内存库、虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Store } from '../../core/server/index.js';
import { WarehouseDaily } from '../../flow/server/index.js';
import { relatedBusiness } from '../server/related-business.js';
import { buildWorkbench } from '../server/workbench.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { orderedPurchase, saveDoc } from '../../../tests/support/receive-fixture.js';
import { planOf, readsOf } from '../../../tests/support/sql-reads.js';

const DAY = '2026-10-22',
  PAST = '2026-09-01';

/** 历史单据：把这几张单据各复制一份挪到 PAST（有计划日的计划日也挪过去），第 from 到 to 份；只为把表撑大，不建关联 */
function seedHistory(store: Store, ids: readonly number[], from: number, to: number) {
  const copy = store.db.prepare(
    `INSERT INTO flow_documents(kind,number,date,status,planned_date,delivered_at,order_batch_id,actor_id,actor_name,created_at,updated_at,document)
      SELECT kind,number||'-H'||?,?,status,iif(planned_date IS NULL,NULL,?),delivered_at,order_batch_id,actor_id,actor_name,created_at,updated_at,
        iif(planned_date IS NULL,document,json_set(document,'$.plannedDate',?))
      FROM flow_documents WHERE id=?`,
  );
  for (let i = from; i <= to; i++) for (const id of ids) copy.run(i, PAST, PAST, PAST, id);
}

/** 这天：按订货单到货 100 张（已入库）、50 张（待入库）；送货 d1 计划这天、这天出库，d2 计划这天待送货 */
function world() {
  const f = flowFixture();
  const p = orderedPurchase(f, clerk);
  const a1 = p.receive('100', '虚构送货-1', { date: DAY }).arrival,
    a2 = p.receive('50', '虚构送货-2', { date: DAY, pending: true }).arrival;
  f.stockIn('100');
  const order = f.order(100);
  const delivery = () =>
    saveDoc(f.flow, 'delivery', { date: DAY, plannedDate: DAY, customerId: f.customer.id, lines: [{ orderId: order.id, orderLineId: order.lines[0].id, stockId: f.finished.id, quantity: '10' }] }, clerk);
  const d1 = delivery();
  f.confirmId(d1.id, { shipDate: DAY });
  const d2 = delivery();
  return { ...f, p, a1, a2, d1, d2 };
}

/** 读这种单据全部表头、全部到货事件的读法（不带日期、编号范围） */
const wholeKind = (sql: string) => /FROM flow_documents WHERE kind='(arrival|delivery)' ORDER BY/.test(sql);

test('台账按天看、今日概览、采购单关联面板：历史单据 30 张和 300 张发出的语句、读出的行数一样多，不读整类表头；当天的结果不变', () => {
  const w = world();
  try {
    const daily = new WarehouseDaily(w.store);
    /** 把历史单据（已入库的到货单和 d1 的复制）补到 n 份，再量一遍 */
    const measure = (n: number, seeded: number) => {
      seedHistory(w.store, [w.a1.id, w.d1.id], seeded + 1, n);
      const measured = {
        arrival: readsOf(w.store, () => daily.get({ kind: 'arrival', date: DAY })),
        delivery: readsOf(w.store, () => daily.get({ kind: 'delivery', date: DAY })),
        workbench: readsOf(w.store, () => buildWorkbench(w.store, DAY)),
        related: readsOf(w.store, () => relatedBusiness(w.store, 'purchases', w.p.purchase.id)),
      };
      for (const [name, m] of Object.entries(measured)) assert.deepEqual(m.seen.filter(wholeKind), [], name + ' 不读整类表头');
      // 圈当天编号、数日历、数待核对的都走索引，不整表扫单据
      for (const sql of [...measured.arrival.seen, ...measured.delivery.seen, ...measured.workbench.seen])
        assert.doesNotMatch(planOf(w.store, sql), /SCAN flow_documents\b/, sql);
      const { arrival, delivery, workbench, related } = measured;
      assert.ok(arrival.result.kind === 'arrival' && delivery.result.kind === 'delivery');
      // 历史那天的计数跟着份数走，算在 SQL 里
      assert.deepEqual(arrival.result.counts?.[PAST], { planned: 0, completed: n, pending: 0, total: n });
      assert.deepEqual(delivery.result.counts?.[PAST], { planned: n, completed: n, pending: 0, total: n });
      return {
        reads: Object.fromEntries(Object.entries(measured).map(([name, m]) => [name, [m.seen.length, m.rows]])),
        results: {
          arrival: [arrival.result.records.map((r) => r.flowId), arrival.result.summary, arrival.result.counts?.[DAY]],
          delivery: [delivery.result.records.map((r) => r.id), delivery.result.summary, delivery.result.counts?.[DAY]],
          workbench: workbench.result,
          related: related.result?.arrivals.map((r) => r.flowId),
        },
      };
    };
    const small = measure(30, 0),
      large = measure(300, 30);
    assert.deepEqual(large.reads, small.reads, '30 张和 300 张：' + JSON.stringify(small.reads) + ' / ' + JSON.stringify(large.reads));
    assert.deepEqual(large.results, small.results);
    assert.deepEqual(small.results, {
      arrival: [[w.a2.id, w.a1.id], { planned: 0, completed: 1, pending: 0 }, { planned: 0, completed: 1, pending: 0, total: 1 }],
      delivery: [[w.d2.id, w.d1.id], { planned: 2, completed: 1, pending: 1 }, { planned: 2, completed: 1, pending: 1, total: 2 }],
      workbench: {
        date: DAY, toOrder: 0, pendingArrivals: 1, arrivalsToday: 1, stockedToday: 1, activeTasks: 0, tasksToday: 0, productionToday: 0, deliveriesToday: 1, pendingDeliveries: 1,
      },
      related: [w.a2.id, w.a1.id],
    });
  } finally {
    w.store.close();
  }
});
