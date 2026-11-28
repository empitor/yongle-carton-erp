/**
 * 模块修复的终态登记（tests/checks/module-map.ts 的 finalModules、tableOwners、tablePrefixOwners、apiOwners）自己对得上。
 * 拦什么：模块、表、前缀、路径重复登记；用了不存在的或层号不更低的模块；主人写了不认识的名字；终态没有表的模块登记了表；
 * 页面和地址一栏和地址登记对不上；源码文件落不进终态的模块（server/、src/ 的新子目录落到装配也算）；登记的路径不存在。
 * 为什么：按终态查的几条检查（module-own-*）照这份登记判主人，登记错了，查出来的基线跟着错。
 * 被拦了先想：多半是 module-map.ts 的登记没跟上代码（加了文件、目录、表、地址），改登记；
 * 模块有哪些、谁用谁、表和地址归谁要改的，是改终态，先问用户（docs/计划/模块修复.md）。
 * 例外登记在本文件的 sameLayerUses。
 */
import assert from 'node:assert/strict';
import { existsSync, statSync } from 'node:fs';
import { test } from 'node:test';
import { recordEntities } from '../../shared/business/index.js';
import {
  apiOwner, apiOwners, finalModuleOf, finalModules, modules, tableOwner, tableOwners, tablePrefixOwners,
  type FinalModule,
} from './module-map.js';
import { all } from './module-refs.js';

type Registry = {
  modules: FinalModule[];
  tables: typeof tableOwners;
  prefixes: typeof tablePrefixOwners;
  apis: typeof apiOwners;
};
const real: Registry = { modules: finalModules, tables: tableOwners, prefixes: tablePrefixOwners, apis: apiOwners };
const currentNames = modules.map((m) => m.name);

/**
 * 同层之间的用法：终态图第 2 层的三个业务模块是从下往上一个用一个。只许用表里排在自己前面的（所以不会成循环），
 * 别的同层用法都拦。
 */
const sameLayerUses = ['采购库存 → 客户产品订单', '单据流转 → 客户产品订单', '单据流转 → 采购库存'];

const repeated = (kind: string, names: string[]) =>
  [...new Set(names.filter((n, i) => names.indexOf(n) !== i))].map((n) => kind + ' ' + n + ' 登记了不止一次，只留一处');

function duplicateProblems(r: Registry) {
  const tables = r.tables.flatMap((o) => o.tables.split(' '));
  return [
    ...repeated('模块', r.modules.map((m) => m.name)),
    ...repeated('表', tables),
    ...repeated('表前缀', r.prefixes.map((o) => o.prefix)),
    ...tables
      .filter((t) => r.prefixes.some((o) => t.startsWith(o.prefix)))
      .map((t) => '表 ' + t + ' 已经按前缀归了主人，从 tableOwners 删掉'),
    ...repeated('地址前缀', r.apis.map((o) => o.prefix)),
    ...repeated('路径', r.modules.flatMap((m) => m.paths)),
  ];
}

/** 这一条是不是靠 sameLayerUses 放行的同层引用 */
function passesAsSameLayer(r: Registry, from: FinalModule, use: string, allowed: string[]) {
  const at = r.modules.findIndex((m) => m.name === use);
  const sameLayer = from.name !== '装配' && at >= 0 && r.modules[at].layer === from.layer;
  return sameLayer && at < r.modules.indexOf(from) && allowed.includes(from.name + ' → ' + use);
}

/** 一个模块用另一个模块行不行；行就返回 undefined */
function useProblem(r: Registry, from: FinalModule, use: string, allowed: string[]) {
  const at = r.modules.findIndex((m) => m.name === use);
  const label = from.name + ' → ' + use;
  if (use === '*') return from.name === '装配' ? undefined : label + '：只有装配能写 *，写出用到的模块';
  if (at < 0) return label + '：终态里没有这个模块';
  if (use === '基础') return label + '：每个模块都用基础，uses 里不写';
  const to = r.modules[at];
  if (from.name === '装配' || to.layer < from.layer || passesAsSameLayer(r, from, use, allowed)) return undefined;
  return label + '：只能用层号更低的模块（' + from.layer + ' 层用了 ' + to.layer + ' 层）';
}

function useProblems(r: Registry, allowed = sameLayerUses) {
  const used = new Set(
    r.modules.flatMap((m) => m.uses.filter((u) => passesAsSameLayer(r, m, u, allowed)).map((u) => m.name + ' → ' + u)),
  );
  return [
    ...r.modules.flatMap((m) => m.uses.flatMap((u) => useProblem(r, m, u, allowed) ?? [])),
    ...allowed.filter((label) => !used.has(label)).map((label) => label + '：没有靠它放行的同层引用了，从 sameLayerUses 删掉'),
  ];
}

function ownerProblems(r: Registry, current = currentNames) {
  const finals = new Set(r.modules.map((m) => m.name));
  const entries = [
    ...r.tables.map((o) => ({ ...o, what: '表 ' + o.tables })),
    ...r.prefixes.map((o) => ({ ...o, what: '表前缀 ' + o.prefix })),
    ...r.apis.map((o) => ({ ...o, what: '地址 ' + o.prefix })),
  ];
  return entries.flatMap(({ what, owner, now }) => {
    const bad: string[] = [];
    if (!finals.has(owner)) bad.push(what + '：owner 写的 ' + owner + ' 不是终态的模块');
    if (now === owner) bad.push(what + '：now 和 owner 一样，删掉 now');
    if (!current.includes(now ?? owner))
      bad.push(what + '：现在的主人 ' + (now ?? owner) + ' 不是模块表 modules 里的模块，用 now 写现在归谁');
    return bad;
  });
}

/** 终态图写“无”表的模块不能登记表 */
function noTableProblems(r: Registry) {
  const none = new Set(r.modules.filter((m) => m.tableNote.startsWith('无')).map((m) => m.name));
  return [...r.tables.map((o) => ({ what: o.tables, owner: o.owner })), ...r.prefixes.map((o) => ({ what: o.prefix, owner: o.owner }))]
    .filter((o) => none.has(o.owner))
    .map((o) => o.what + ' 登记给了 ' + o.owner + '：它的 tableNote 写的是没有表');
}

/** “页面和地址”一栏里反引号写的地址前缀；`/<档案>/…` 展开成六类档案 */
const pageAddresses = (m: FinalModule) =>
  [...m.pages.matchAll(/`(\/[^`]*)`/g)].flatMap(([, address]) =>
    address.includes('<档案>') ? recordEntities.map((e) => address.replace('<档案>', e)) : [address],
  );

function addressProblems(r: Registry) {
  const missing = r.modules.flatMap((m) =>
    pageAddresses(m).flatMap((address) => {
      const owner = r.apis.find((o) => o.prefix === address)?.owner;
      if (owner === m.name) return [];
      return [m.name + ' 的 pages 写了 ' + address + '，apiOwners 里' + (owner ? '归了 ' + owner : '没登记')];
    }),
  );
  const unwritten = r.apis.flatMap((o) => {
    const own = r.modules.find((m) => m.name === o.owner);
    if (o.note || (own && pageAddresses(own).includes(o.prefix))) return [];
    const parent = r.apis
      .filter((p) => o.prefix.startsWith(p.prefix + '/'))
      .sort((a, b) => b.prefix.length - a.prefix.length)[0];
    if (parent?.owner === o.owner) return [];
    return [o.prefix + '（' + o.owner + '）：终态图没写给它，和上一级前缀的主人也不同，要么写进它的 pages，要么加 note 说明'];
  });
  return [...missing, ...unwritten];
}

const coverageProblems = (r: Registry, files: string[]) =>
  files
    .filter((f) => !finalModuleOf(f, r.modules))
    .map((f) => f + '：落不进终态的模块，在 module-map.ts 的 finalModules 某个模块的 paths 登记它或它的目录');

/** 登记的路径现在是目录还是文件；没有是 undefined */
const kindOf = (p: string) => (existsSync(p) ? (statSync(p).isDirectory() ? 'dir' : 'file') : undefined);
const pathProblems = (r: Registry) =>
  r.modules.flatMap((m) =>
    m.paths
      .filter((p) => kindOf(p) !== (p.endsWith('/') ? 'dir' : 'file'))
      .map((p) => m.name + ' 的 ' + p + '：没有这个' + (p.endsWith('/') ? '目录' : '文件') + '，改成现在的位置或删掉'),
  );

// ---------- 回归样例用的改坏的小登记表 ----------
const sample = (name: string, layer: number, more: Partial<FinalModule> = {}): FinalModule => ({
  name, layer, uses: [], tableNote: '一些表', pages: '无', change: '不变', paths: [], ...more,
});
const registry = (more: Partial<Registry>): Registry => ({ modules: [], tables: [], prefixes: [], apis: [], ...more });
/** 每一段话都要在拦下的结果里出现，且没有多拦 */
function assertBlocked(problems: string[], expected: string[]) {
  assert.equal(problems.length, expected.length, '拦下的是：' + problems.join('；'));
  for (const text of expected) assert.ok(problems.some((p) => p.includes(text)), '应拦住 ' + text + '，实际：' + problems.join('；'));
}

test('终态里模块、表、表前缀、地址前缀、路径都只登记一次', () => {
  assert.deepEqual(duplicateProblems(real), []);
  const bad = registry({
    modules: [sample('甲', 0, { paths: ['server/a/'] }), sample('甲', 1, { paths: ['server/a/'] })],
    tables: [{ owner: '甲', tables: 't1 fin_x' }, { owner: '乙', tables: 't1' }],
    prefixes: [{ prefix: 'fin_', owner: '甲' }, { prefix: 'fin_', owner: '甲' }],
    apis: [{ prefix: '/a', owner: '甲' }, { prefix: '/a', owner: '乙' }],
  });
  assertBlocked(duplicateProblems(bad), ['模块 甲', '表 t1 登记', '表前缀 fin_', '表 fin_x 已经按前缀', '地址前缀 /a', '路径 server/a/']);
});

test('终态里只用层号更低的模块，同层的只有登记过的几条', () => {
  assert.deepEqual(useProblems(real), []);
  const bad = registry({
    modules: [
      sample('基础', 0),
      sample('甲', 1, { uses: ['丙', '没有的', '基础', '*'] }),
      sample('乙', 1, { uses: ['甲'] }),
      sample('丙', 2),
      sample('装配', 3, { uses: ['*'] }),
    ],
  });
  assertBlocked(useProblems(bad, []), ['甲 → 丙', '甲 → 没有的', '甲 → 基础', '甲 → *', '乙 → 甲']);
  // 同层的例外只认排在前面的（反过来登记也拦，免得成循环），没放行任何引用的例外要删
  const pair = registry({ modules: [sample('甲', 1, { uses: ['乙'] }), sample('乙', 1, { uses: ['甲'] })] });
  assertBlocked(useProblems(pair, ['甲 → 乙', '乙 → 甲', '乙 → 丙']), [
    '甲 → 乙：只能用层号更低', '甲 → 乙：没有靠它放行', '乙 → 丙：没有靠它放行',
  ]);
  // 依赖还在，但已经不是同层了（用的一方挪到了上一层），例外同样过期
  const moved = registry({
    modules: [sample('客户产品订单', 2), sample('采购库存', 3, { uses: ['客户产品订单'] })],
  });
  assertBlocked(useProblems(moved, ['采购库存 → 客户产品订单']), ['采购库存 → 客户产品订单：没有靠它放行']);
});

test('表和地址的主人是终态模块，现在的主人是模块表里的模块', () => {
  assert.deepEqual(ownerProblems(real), []);
  const bad = registry({
    modules: [sample('甲', 0), sample('新', 1)],
    tables: [{ owner: '没有的', now: '甲', tables: 't1' }],
    prefixes: [{ prefix: 'x_', owner: '甲', now: '甲' }],
    apis: [{ prefix: '/new', owner: '新' }, { prefix: '/old', owner: '甲', now: '早没了' }],
  });
  assertBlocked(ownerProblems(bad, ['甲']), [
    'owner 写的 没有的', '表前缀 x_：now 和 owner 一样', '地址 /new：现在的主人 新', '地址 /old：现在的主人 早没了',
  ]);
});

test('终态没有表的模块没登记表', () => {
  assert.deepEqual(noTableProblems(real), []);
  const bad = registry({
    modules: [sample('甲', 0, { tableNote: '无（用基础的归档标记）' })],
    tables: [{ owner: '甲', tables: 't1' }],
    prefixes: [{ prefix: 'x_', owner: '甲' }],
  });
  assertBlocked(noTableProblems(bad), ['t1 登记给了 甲', 'x_ 登记给了 甲']);
});

test('页面和地址一栏写的前缀和地址登记对得上，另外多登记的和上一级同主人或写了原因', () => {
  assert.deepEqual(addressProblems(real), []);
  const bad = registry({
    modules: [sample('甲', 0, { pages: '甲页；`/a`、`/b`、`/c`' }), sample('乙', 1, { pages: '删除窗；`/<档案>/batch`' })],
    apis: [
      { prefix: '/a', owner: '甲' },
      { prefix: '/b', owner: '乙', note: '改给了乙' },
      ...recordEntities.filter((e) => e !== 'orders').map((e) => ({ prefix: '/' + e + '/batch', owner: '乙' })),
      { prefix: '/a/:id/x', owner: '甲' },
      { prefix: '/a/:id/y', owner: '乙' },
      { prefix: '/a/:id/z', owner: '乙', note: '有原因' },
      { prefix: '/lone', owner: '甲' },
    ],
  });
  assertBlocked(addressProblems(bad), [
    '/b，apiOwners 里归了 乙', '/c，apiOwners 里没登记', '/orders/batch，apiOwners 里没登记', '/a/:id/y（乙）', '/lone（甲）',
  ]);
});

test('server、shared、src 的每个源码文件都落进一个终态模块', () => {
  assert.deepEqual(coverageProblems(real, all), []);
  const blocked = ['server/brand-new/a.ts', 'src/brand-new/a.ts', 'src/brand-new/deep/a.tsx', 'shared/brand-new/a.ts'];
  const allowed = ['server/app.ts', 'src/App.tsx', 'src/mobile/a.ts', 'server/core/a.ts', 'shared/core/a.ts', 'src/ui/a.ts'];
  assertBlocked(coverageProblems(real, [...blocked, ...allowed]), blocked);
});

test('终态模块登记的路径都真有', () => {
  assert.deepEqual(pathProblems(real), []);
  const bad = registry({
    modules: [sample('甲', 0, { paths: ['server/core/', 'server/gone/', 'server/gone.ts', 'server/core', 'server/app.ts/'] })],
  });
  assertBlocked(pathProblems(bad), ['server/gone/', 'server/gone.ts', 'server/core：', 'server/app.ts/']);
});

test('按终态和现状取主人：最长的路径、最具体的前缀算数，现在的主人和终态不同的分开取', () => {
  const files: [string, string][] = [
    ['server/flow/finance-facts/facts.ts', '财务取数'],
    ['server/flow/stock/stock-views.ts', '采购库存'],
    ['server/flow/rules/service.ts', '单据流转'],
    ['src/admin/BotCard.tsx', '收件箱'],
    ['src/admin/RecordTable.tsx', '数据管理'],
    // 混着几家的目录里逐个登记的文件盖过目录的主人
    ['src/records/PurchasesPage.tsx', '采购库存'],
    ['src/records/TrashPage.tsx', '删除归档'],
    ['src/records/TodayQueue.tsx', '业务总览'],
    ['src/editors/SupplierEditor.tsx', '采购库存'],
    ['src/recordkit/DatabaseDeleteDialog.tsx', '删除归档'],
    ['src/warehouse/DeliveryPlanDialog.tsx', '单据流转'],
    ['src/warehouse/stock-api.ts', '采购库存'],
    ['server/app.ts', '装配'],
  ];
  for (const [file, owner] of files) assert.equal(finalModuleOf(file)?.name, owner, file);
  // 没登记的子目录没有主人，按终态查的各条检查和上面的覆盖自检看到的是同一个结果
  for (const file of ['server/new/sample.ts', 'src/new/sample.ts']) assert.equal(finalModuleOf(file), undefined, file);
  const tables: [string, string, string][] = [
    ['inbox_files', '收件箱', '识别导入'],
    ['fin_events', '财务', '财务'],
    ['sqlite_sequence', '基础', '基础'],
  ];
  for (const [table, final, now] of tables)
    assert.deepEqual([tableOwner(table, 'final'), tableOwner(table, 'now')], [final, now], table);
  assert.equal(tableOwner('no_such_table', 'final'), undefined);
  const apis: [string, string, string][] = [
    ['/products/:id', '客户产品订单', '订单服务'],
    ['/products/:id/marks', '客户产品订单', '客户产品订单'],
    ['/products/batch', '删除归档', '删除归档'],
    ['/flow/sources?kind=1', '识别导入', '识别导入'],
    ['/flow/sources/:id/file', '单据流转', '单据流转'],
  ];
  for (const [path, final, now] of apis) assert.deepEqual([apiOwner(path, 'final'), apiOwner(path, 'now')], [final, now], path);
  assert.equal(apiOwner('/productsx', 'final'), undefined);
});

test('地址：终态按段比（参数段配字面编号、:id、联合展开出的每个值，取最具体的），现状照旧逐字比', () => {
  const cases: [string, string, string][] = [
    // 现状按字面前缀比，写了具体编号仍归上一级前缀的主人：原来拦住的地址不能因为终态的比法放行
    ['/flow/sources/42/file', '单据流转', '识别导入'],
    ['/flow/sources/:id/file', '单据流转', '单据流转'],
    // 请求地址里的字面量联合由扫描器展开成每个值，各自要落对
    ['/flow/sources/7/file', '单据流转', '识别导入'],
    ['/flow/sources/original/file', '单据流转', '识别导入'],
    ['/flow/sources/42/file?download=1', '单据流转', '识别导入'],
    ['/flow/sources/42', '识别导入', '识别导入'],
    ['/flow/sources/42/files', '识别导入', '识别导入'],
    ['/flow/sources//file', '识别导入', '识别导入'],
    ['/products/42/marks', '客户产品订单', '订单服务'],
    ['/products/42/marks/3', '客户产品订单', '订单服务'],
    ['/products/42', '客户产品订单', '订单服务'],
  ];
  for (const [path, final, now] of cases) assert.deepEqual([apiOwner(path, 'final'), apiOwner(path, 'now')], [final, now], path);
  // 段数一样时逐字相同的段多的更具体，和登记的先后无关
  const owners = [
    { prefix: '/a/:id/c', owner: '参数' },
    { prefix: '/a/b/c', owner: '逐字' },
  ];
  for (const list of [owners, [...owners].reverse()]) {
    assert.equal(apiOwner('/a/b/c', 'final', list), '逐字');
    assert.equal(apiOwner('/a/1/c', 'final', list), '参数');
    // 请求里认不出的 :id 段配不上逐字的前缀
    assert.equal(apiOwner('/a/:id/c', 'final', list), '参数');
  }
});
