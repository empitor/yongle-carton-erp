// 到货、送货页“已归档”档（GET /flow?rules=warehouse&archived=1，带 page）：结果、排序、筛出多少、页码和总数，
// 和改前整档组装再按到货送货页的规则筛排、分页的（下面 wholeTab 照抄改前 router.ts 的读法）逐条相同；只组装这一页。
// 内存库、虚构数据：送货单出库时间跨业务日零点前后、同一天好几张、各种状态和被更正的，往来单位两家，另有没归档的几张不该出现。
import { after, before, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { pageRows } from '../../core/server/index.js';
import { flowEntity, flowLists } from '../shared/index.js';
import { flowStatusChoices } from '../web/flow-words.js';
import { writeFlowDocument } from '../server/documents/document-store.js';
import { storedDocument } from '../server/documents/read.js';
import { withPurchaseRefs } from '../server/documents/list-ids.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { flowChanges } from './flow-changes-fixture.js';

type Kind = 'arrival' | 'delivery';
type Filter = { party?: string; state?: string; from?: string; to?: string };

const f = flowFixture();
const changes = flowChanges(f.store, clerk);
let h: Awaited<ReturnType<typeof startHttp>>;
const DAYS = ['2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04'];
// 出库时间：UTC 15:59、16:00 落在业务日零点两边，04:00 是当天白天
const SHIPPED_AT = ['T15:59:00.000Z', 'T16:00:00.000Z', 'T04:00:00.000Z'];
const parties: Record<Kind, string[]> = { arrival: [], delivery: [] };

/** 改状态（取消、撤销、待核对），被更正的另记替代单 */
function setStatus(id: number, status: string, replacedBy?: number) {
  const doc = storedDocument(f.store, id);
  writeFlowDocument(f.store, id, replacedBy ? { ...doc, replacedBy } : doc, { status });
}
const archive = (kind: Kind, id: number) => f.store.markArchived(flowEntity(kind), id, clerk.id);

/** 送货单：待送货、送货中、已送达、已取消、已撤销、已更正轮着来；每 7 张有一张不归档 */
function deliveries(customers: number[]) {
  for (let i = 0; i < 60; i++) {
    const state = i % 6,
      shipped = state === 0 || (state === 3 && i % 2) ? undefined : DAYS[(i * 5 + 2) % 4] + SHIPPED_AT[i % 3];
    const id = changes.confirmed('delivery', DAYS[i % 4], {
      plannedDate: DAYS[(i * 3 + 1) % 4],
      customerId: customers[i % 3 ? 0 : 1],
      ...(i % 5 ? { customerName: '虚构客户' + (i % 3 ? '甲' : '乙') } : {}),
      lines: [{ orderId: 1, orderLineId: 1, stockId: f.finished.id, quantity: '1' }],
      ...(shipped ? { shippedAt: shipped } : {}),
      ...(state === 2 ? { deliveredAt: DAYS[(i + 1) % 4] } : {}),
    });
    if (state === 0) setStatus(id, 'draft');
    if (state === 3) setStatus(id, 'cancelled');
    if (state === 4) setStatus(id, 'reversed');
    if (state === 5) setStatus(id, 'reversed', id - 1);
    if (i % 7) archive('delivery', id);
  }
}

/** 到货单：已入库、待入库、已取消、已撤销（其中一些被更正）轮着来；每 7 张有一张不归档 */
function arrivals(suppliers: number[]) {
  for (let i = 0; i < 30; i++) {
    const id = changes.confirmed('arrival', DAYS[(i * 3) % 4], {
      supplierId: suppliers[i % 3 ? 0 : 1],
      ...(i % 5 ? { supplierName: '虚构供应商' + (i % 3 ? '甲' : '乙') } : {}),
      reference: 'GYS-虚构-' + i,
      lines: [{ stockId: f.raw.id, item: { name: f.raw.name, unit: '张' }, quantity: '1' }],
    });
    if (i % 4 === 1) setStatus(id, 'draft');
    if (i % 4 === 2) setStatus(id, 'cancelled');
    if (i % 4 === 3) setStatus(id, 'reversed', i % 8 === 7 ? id - 1 : undefined);
    if (i % 7) archive('arrival', id);
  }
}

before(async () => {
  const customers = [f.customer.id, f.base.customer({ name: '虚构客户乙' }).id],
    suppliers = [f.supplier.id, f.base.supplier({ name: '虚构供应商乙' }).id];
  deliveries(customers);
  arrivals(suppliers);
  parties.delivery = [...customers.map((id) => 'c' + id), 'c999999'];
  parties.arrival = [...suppliers.map((id) => 's' + id), 's999999'];
  h = await startHttp(f.store);
});
after(async () => {
  await h.close();
  f.store.close();
});

/** 改前的读法：这一档整档组装（带归档的）、到货行补采购单、按到货送货页的规则筛排，再分页；总数是这一档的张数 */
function wholeTab(kind: Kind, o: Filter, page: number, pageSize: number) {
  const docs = f.flow.list(kind, true, undefined, [...f.store.archivedIds(flowEntity(kind))]).filter((d) => d.archived);
  const shown = flowLists.warehouseRows(kind, withPurchaseRefs(f.store, docs), {
    scope: 'all', q: '', party: o.party ?? '', status: o.state ?? '', from: o.from ?? '', to: o.to ?? '',
  });
  return { ...pageRows(shown, { page, pageSize }), totalRecords: docs.length };
}

const path = (kind: Kind, o: Filter, page: number, pageSize: number) =>
  '/flow?' + new URLSearchParams({ withMetrics: '1', kind, archived: '1', rules: 'warehouse', page: String(page), pageSize: String(pageSize), ...o });
async function answer(url: string) {
  const r = await h.get(url);
  assert.equal(r.status, 200, url);
  return z.record(z.string(), z.unknown()).parse(await r.json());
}

/** 每种单据要比的筛选：不筛、各家往来单位、每个状态叫法、日期范围和几样合起来 */
function filters(kind: Kind): Filter[] {
  return [
    {},
    ...parties[kind].map((party) => ({ party })),
    ...flowStatusChoices[kind].map((state) => ({ state })),
    { from: DAYS[1] },
    { to: DAYS[2] },
    { from: DAYS[1], to: DAYS[1] },
    { party: parties[kind][0], state: flowStatusChoices[kind][1], from: DAYS[1] },
  ];
}

test('到货、送货页“已归档”档：每种筛选、每一页（含超出的页码）和改前整档组装再筛排分页的逐条相同', async () => {
  const PAGE_SIZE = 7;
  let compared = 0;
  for (const kind of ['delivery', 'arrival'] as const) {
    for (const o of filters(kind)) {
      const last = Math.max(1, Math.ceil(wholeTab(kind, o, 1, PAGE_SIZE).filteredRecords / PAGE_SIZE));
      for (const page of new Set([1, 2, last, 99])) {
        const { metrics, ...got } = await answer(path(kind, o, page, PAGE_SIZE));
        assert.deepEqual(got, JSON.parse(JSON.stringify(wholeTab(kind, o, page, PAGE_SIZE))), kind + ' ' + JSON.stringify(o) + ' 第 ' + page + ' 页');
        assert.deepEqual(metrics, { open: 0, overdue: 0, completable: 0, waiting: 0 });
        compared++;
      }
    }
    // 造的数据要有分量：不筛的一档要好几页，每个状态都筛得出
    assert.ok(wholeTab(kind, {}, 1, PAGE_SIZE).filteredRecords > PAGE_SIZE * 3, kind);
    for (const state of flowStatusChoices[kind])
      assert.ok(wholeTab(kind, { state }, 1, PAGE_SIZE).filteredRecords > 0, kind + ' ' + state);
  }
  assert.ok(compared > 60);
});

test('“已归档”档只组装这一页：整行读出的单据不超过一页的张数', async () => {
  const prepare = f.store.db.prepare.bind(f.store.db),
    whole: ReturnType<typeof mock.method>[] = [];
  f.store.db.prepare = (sql: string) => {
    const statement = prepare(sql);
    if (sql.startsWith('SELECT * FROM flow_documents')) whole.push(mock.method(statement, 'all'));
    return statement;
  };
  try {
    await answer(path('delivery', {}, 2, 5));
    await answer(path('arrival', { party: parties.arrival[0] }, 1, 5));
  } finally {
    f.store.db.prepare = prepare;
  }
  const read = whole.reduce((n, m) => n + m.mock.calls.reduce((k, c) => k + (Array.isArray(c.result) ? c.result.length : 0), 0), 0);
  assert.ok(read <= 10, '整行读了 ' + read + ' 张');
});
