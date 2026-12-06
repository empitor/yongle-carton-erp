// 采购单列表（GET /purchases，modules/operations/server/router.ts 的 purchaseList）：先按轻量行筛、排、切页，只组装这一页。
// 和“整类组装再筛再切页”的老做法逐个查询比回答：结果、排序、总数、统计、供应商下拉都要一模一样。内存库、虚构数据。
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { pageRows, Store } from '../../core/server/index.js';
import { OperationsService } from '../server/index.js';
import '../../flow/server/index.js';
import { matchesPurchase, operationsSharedForAssistant, purchaseFilterSchema, type PurchaseView } from '../shared/index.js';
import { actor } from '../../../tests/support/actor-fixture.js';
import { businessBase } from '../../../tests/support/business-base-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { receiveLines } from '../../../tests/support/receive-fixture.js';

const admin = { name: '采购列表测试管理员（虚构）', password: 'Fictional-purchase-list-123' };
const day = (d: number) => '2026-10-' + String(d).padStart(2, '0');
/** 造几张采购单（逐页翻的每页 6 张，翻得到好几页） */
const PURCHASES = 20;

/** 明细的几种写法：名称、规格、材质、楞型各不相同，关键字能搜到其中一样，也能跨栏目搜（空格连起来） */
const lineVariants = [
  { name: '三层纸板（虚构）', specification: '', material: '', flute: '' },
  { name: '五层Kraft纸板（虚构）', specification: '加厚', material: 'K=A', flute: 'BC' },
  { name: '面纸（虚构）', specification: '防潮 双面', material: '白板', flute: 'E' },
];

/**
 * 二十张采购单：四家供应商（有一家名字带大写字母）、三种单头状态、没到货、部分到货、全部到货、到货后取消、
 * 单头和明细各自挂订单、预计到货有空的、过去的和以后的（同一天的好几张，按交期排要看编号）、几张归档。
 */
function seed(store: Store) {
  const base = businessBase(actor, store),
    ops = base.ops;
  const suppliers = ['甲纸业（虚构）', 'ABC Paper（虚构）', '丙包装材料（虚构）', '丁纸板厂（虚构）'].map((name) => base.supplier({ name }));
  const customer = base.customer(),
    product = base.product();
  const orders = [1, 2, 3].map((n) => base.order(customer, [base.line(product, 100 * n)]));
  const ids: number[] = [];
  for (let i = 0; i < PURCHASES; i++) {
    const lineCount = 1 + (i % 3);
    const lines = Array.from({ length: lineCount }, (_, k) => ({
      ...lineVariants[(i + k) % lineVariants.length],
      name: lineVariants[(i + k) % lineVariants.length].name + '-' + k,
      length: 1000 + k,
      width: 800,
      dimensionUnit: 'mm',
      unit: '张',
      quantity: String(100 * (k + 1)),
      unitPrice: '1.2000',
      priceBasis: 'quantity',
      customerOrderId: i % 4 === 1 && k === 0 ? orders[(i + 1) % 3].id : null,
    }));
    const expectedDate = i % 5 === 0 ? null : i % 5 === 1 ? '2027-0' + (1 + (i % 3)) + '-15' : day(20 + (i % 3));
    const saved = ops.savePurchase(
      {
        supplierId: suppliers[i % 4].id,
        customerOrderId: i % 3 === 0 ? orders[i % 3].id : null,
        orderDate: day(1 + (i % 19)),
        expectedDate,
        status: i % 6 === 0 ? '待订货' : '已订货',
        notes: i % 7 === 0 ? '加急 第' + i + '张' : '',
        lines,
      },
      actor,
    );
    ids.push(saved.id);
    if (saved.baseStatus === '已订货') receive(store, saved, i);
    // 取消：部分到货的、没到货的、待订货的各有（全部到货的不能取消）
    if ((i % 9 === 5 && i % 4 !== 2) || i === 12) {
      const now = ops.views.purchases(false, saved.id)[0];
      ops.changePurchaseStatus(saved.id, 'cancel', { expectedVersion: now.version, requestId: randomUUID(), reason: '虚构取消' }, actor);
    }
    if (i % 10 === 7) store.markArchived('purchases', saved.id, 'fictional-archiver');
  }
  return ids;
}

/** 到货：i 除以 4 余 0 不到货，余 1 第一行到一半，余 2 全部到齐，余 3 第一行到齐、别的行不到 */
function receive(store: Store, p: { id: number; lines: { id: number; quantity: string }[] }, i: number) {
  const plan = i % 4;
  if (plan === 0) return;
  const items =
    plan === 1
      ? [{ lineId: p.lines[0].id, quantity: String(Number(p.lines[0].quantity) / 2) }]
      : plan === 2
        ? p.lines.map((l) => ({ lineId: l.id, quantity: l.quantity }))
        : [{ lineId: p.lines[0].id, quantity: p.lines[0].quantity }];
  receiveLines(store, p.id, { date: day(25), items }, actor);
}

/** 老做法：整类组装、再筛、再切页（改之前 purchaseList 的原样），当作对照；full 是整类组装好的采购单 */
function reference(full: PurchaseView[], query: Record<string, string>) {
  const filter = purchaseFilterSchema.parse(query),
    archived = query.archived;
  const scoped = full.filter((r) => archived !== '1' || r.archived),
    rows = scoped.filter((r) => matchesPurchase(r, filter));
  if (query.withMetrics !== '1') return rows;
  return {
    ...pageRows(rows, query, (row) => row.expectedDate),
    totalRecords: scoped.length,
    metrics: operationsSharedForAssistant.purchaseMetrics(rows),
    suppliers: [...new Map(scoped.map((r) => [r.supplierId, { id: r.supplierId, name: r.supplierName }])).values()],
  };
}

/** 各种筛选：关键字（单号、供应商、备注、明细各栏、大小写、跨栏目、搜不到）、供应商、状态、日期、只看待到货 */
const filters: Record<string, string>[] = [
  {},
  { q: 'kraft' },
  { q: 'KRAFT纸板' },
  { q: 'k=a bc' },
  { q: '防潮 双面 白板' },
  { q: 'abc paper' },
  { q: '加急' },
  { q: '甲纸业（虚构） ' },
  { q: '搜不到的虚构词' },
  { supplierName: 'paper' },
  { supplierName: '纸' },
  { status: '待订货' },
  { status: '已订货' },
  { status: '部分到货' },
  { status: '全部到货' },
  { status: '已取消' },
  { businessStatus: '已订货' },
  { businessStatus: '已取消' },
  { arrivalProgress: '未到货' },
  { arrivalProgress: '部分到货' },
  { arrivalProgress: '全部到货' },
  { start: day(5), end: day(12) },
  { start: day(18) },
  { end: day(3) },
  { pending: '1' },
  { pending: '0' },
  { pending: '1', q: '纸板', start: day(2) },
  { status: '部分到货', arrivalProgress: '部分到货' },
];

// 一套库给下面各条共用（建库约 1 秒，放在准备里）；最后一条会弄坏一张采购单，放在最后
let h: Awaited<ReturnType<typeof startHttp>>, store: Store, ids: number[];
/** 整类组装好的采购单：不带归档的、带归档的 */
const full = { plain: [] as PurchaseView[], all: [] as PurchaseView[] };
before(async () => {
  store = new Store(':memory:');
  h = await startHttp(store, { admin });
  ids = seed(store);
  const views = new OperationsService(store).views;
  full.plain = views.purchases(false);
  full.all = views.purchases(true);
  // 看全部（含已归档的）要超级管理员模式；不带 archived 的照旧不含归档的
  await h.enterSuperMode();
});
after(async () => {
  await h.close();
  store.close();
});

/** 接口的回答和老做法的回答一模一样（按 JSON 比） */
async function same(query: Record<string, string>) {
  const r = await h.get('/purchases?' + new URLSearchParams(query).toString()),
    text = await r.text();
  assert.equal(r.status, 200, text);
  const expected = reference(query.archived ? full.all : full.plain, query);
  assert.deepEqual(JSON.parse(text), JSON.parse(JSON.stringify(expected)), JSON.stringify(query));
}

/** 逐页翻到底，再多翻一页（落到最后一页）；pageSize 6 */
async function everyPage(f: Record<string, string>, sort?: string) {
  const total = reference(f.archived ? full.all : full.plain, f);
  assert.ok(Array.isArray(total));
  for (let page = 1; page <= Math.ceil(total.length / 6) + 1; page++)
    await same({ ...f, withMetrics: '1', page: String(page), pageSize: '6', ...(sort ? { sort } : {}) });
}

test('造的数据各种情况都有：取消、归档、三种到货进度、挂订单的', () => {
  assert.equal(ids.length, PURCHASES);
  const statuses = new Set(full.all.map((p) => p.status));
  assert.deepEqual([...statuses].sort(), ['全部到货', '已取消', '已订货', '待订货', '部分到货'].sort());
  assert.ok(full.all.some((p) => p.archived) && full.all.length > full.plain.length);
  assert.ok(full.all.some((p) => p.status === '已取消' && p.arrivalProgress === '部分到货'));
  assert.ok(full.all.some((p) => p.lines.some((l) => l.customerOrderId !== null)));
});

const ranges = [['平常（不含已归档的）', {}], ['只看已归档的', { archived: '1' }], ['全部（超级管理员）', { archived: 'all' }]] as const;
const shapes = [
  ['下拉（不带统计）', {}],
  ['带统计不分页', { withMetrics: '1' }],
  ['第一页', { withMetrics: '1', page: '1', pageSize: '7', sort: 'recent' }],
] as const;
for (const [rangeName, range] of ranges)
  for (const [shapeName, shape] of shapes)
    test('采购单列表，' + rangeName + '，' + shapeName + '：各种筛选的回答和老做法一模一样', async () => {
      for (const f of filters) await same({ ...range, ...f, ...shape });
    });

const paged: Record<string, string>[] = [{}, { pending: '1' }, { q: '纸板' }, { status: '部分到货' }, { archived: 'all' }];
for (const sort of ['recent', 'oldest', 'name', 'due', undefined])
  test('采购单列表逐页翻到底（排序 ' + (sort ?? '不给') + '）：不筛、只看待到货、搜关键字、按状态、全部，和老做法一模一样', async () => {
    for (const f of paged) await everyPage(f, sort);
  });

test('采购单列表只组装这一页：一张采购单的明细内容读不出来，别的页照常回；它所在的那页不列它、也不少一张，总数扣掉它', async () => {
  // 最早那张（新的在前时排在最后一页）的明细多一个结构里没有的键：整张组装读不出来
  store.db.prepare("UPDATE purchase_lines SET document=json_set(document,'$.unknownKey',1) WHERE purchase_id=?").run(ids[0]);
  const answer = z.object({ rows: z.array(z.object({ id: z.number() })), filteredRecords: z.number(), totalRecords: z.number() });
  const first = await h.get('/purchases?withMetrics=1&page=1&pageSize=10&sort=recent');
  assert.equal(first.status, 200);
  const before = answer.parse(await first.json());
  // 列表只给人看：组装时碰上读不出来的那张，略过、待记出错记录，按新名单整页重查（core 的 storedData.readablePage）
  const last = await h.get('/purchases?withMetrics=1&page=1&pageSize=10&sort=oldest');
  assert.equal(last.status, 200);
  const after = answer.parse(await last.json()),
    listed = after.rows.map((p) => p.id);
  assert.deepEqual(
    [listed.includes(ids[0]), listed.length, after.filteredRecords, after.totalRecords],
    [false, 10, before.filteredRecords - 1, before.totalRecords - 1],
  );
});
