// 到货、送货列表的排序（modules/flow/shared/flow-list.ts 的 warehouseRows，前后端共用）：每张先算好列表日期再排，
// 排出来和改前每次比较都现算的（下面 beforeOrder 照抄改前的比较）逐条相同，排不出先后的照原来的先后；出库日不随比较次数多算。
// 纯数据，不读库；出库时间有落在业务日零点两边的、同一天好几张的，台账记录带待处理标记。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flowLists } from '../shared/index.js';
import { flowStatusChoices } from '../web/flow-words.js';

type Kind = Parameters<typeof flowLists.warehouseRows>[0];
type Row = Parameters<typeof flowLists.warehouseRows>[1][number];
type Filter = Parameters<typeof flowLists.warehouseRows>[2];

const DAYS = ['2026-10-01', '2026-10-02', '2026-10-03'];
// UTC 15:59、16:00 落在业务日零点两边，04:00 是当天白天
const SHIPPED_AT = ['T15:59:00.000Z', 'T16:00:00.000Z', 'T04:00:00.000Z'];
const STATUSES = ['draft', 'confirmed', 'confirmed', 'cancelled', 'reversed'];

/** 第 i 张：状态、日期、计划日、出库送达、待处理标记轮着来（送货、到货一样造，各自的规则只看自己那几项） */
function row(i: number): Row {
  const status = STATUSES[i % STATUSES.length],
    shipped = status !== 'draft' && i % 4 ? DAYS[(i * 7) % 3] + SHIPPED_AT[i % 3] : undefined;
  return {
    id: i + 1,
    status,
    date: DAYS[i % 3],
    ...(i % 5 ? { plannedDate: DAYS[(i * 2 + 1) % 3] } : {}),
    ...(i % 6 === 1 ? { actualDate: DAYS[(i + 2) % 3] } : {}),
    ...(shipped ? { shippedAt: shipped } : {}),
    ...(shipped && i % 3 === 0 ? { deliveredAt: DAYS[(i + 1) % 3] } : {}),
    ...(i % 9 === 4 ? { pending: true } : {}),
    ...(i % 2 ? { customerId: 1 + (i % 2), supplierId: 1 + (i % 2) } : {}),
    lines: [],
  };
}
const rows = Array.from({ length: 120 }, (_, i) => row(i));

/** 改前的比较：每次比较都现算列表日期和要不要处理（照抄改前 flow-list.ts 的 warehouseRows） */
const byDate = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const dateOf = (kind: Kind, r: Row) => flowLists.actualOf(kind, r) || r.plannedDate || r.date || '';
const beforeOrder = (kind: Kind, scope: Filter['scope']) => (a: Row, b: Row) => {
  if (scope === 'open') return byDate(dateOf(kind, a), dateOf(kind, b));
  const pa = flowLists.needsWork(kind, a) ? 0 : 1,
    pb = flowLists.needsWork(kind, b) ? 0 : 1;
  if (pa !== pb) return pa - pb;
  return byDate(dateOf(kind, b), dateOf(kind, a));
};

const filter = (o: Partial<Filter>): Filter => ({ scope: 'all', q: '', party: '', status: '', from: '', to: '', ...o });

test('到货、送货列表排出来和改前每次比较都现算的逐条相同（各档、各种筛选），排不出先后的照原来的先后', () => {
  for (const kind of ['delivery', 'arrival'] as const) {
    const cases = [
      ...(['open', 'all', 'archived'] as const).map((scope) => filter({ scope })),
      filter({ from: DAYS[1] }),
      filter({ scope: 'open', to: DAYS[1] }),
      filter({ party: 'c2' }),
      filter({ party: 's2' }),
      ...flowStatusChoices[kind].map((status) => filter({ status })),
    ];
    for (const o of cases) {
      const got = flowLists.warehouseRows(kind, rows, o);
      const shown = new Set(got);
      const expected = rows.filter((r) => shown.has(r)).sort(beforeOrder(kind, o.scope));
      assert.deepEqual(got.map((r) => r.id), expected.map((r) => r.id), kind + ' ' + JSON.stringify(o));
    }
    assert.ok(flowLists.warehouseRows(kind, rows, filter({ scope: 'open' })).length > 10, kind + ' 造的数据要有待处理的');
  }
});

test('送货列表的出库日每张只算一次，不随比较次数多算', () => {
  let reads = 0;
  // 出库时间每读一次记一下：要不要处理、列表日期各读一次，排序时不再现算
  const counted = rows.map((r) => {
    const copy = { ...r };
    const shippedAt = copy.shippedAt;
    delete copy.shippedAt;
    return Object.defineProperty(copy, 'shippedAt', {
      enumerable: true,
      get: () => {
        reads++;
        return shippedAt;
      },
    });
  });
  flowLists.warehouseRows('delivery', counted, filter({ scope: 'all' }));
  assert.ok(reads <= counted.length * 2, '出库时间读了 ' + reads + ' 次（' + counted.length + ' 张）');
});
