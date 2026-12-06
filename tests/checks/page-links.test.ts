// 页面表的静态扫描（tests/checks/page-links.ts）回归样例：认得的写法扫对，页面或参数是变量的记不定，扫不准的写法直接报错。
// 页面引擎 describe 认不出参数收什么时也报错。扫描用虚构样例；另核对真实登记和服务端链接扫得出。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../../shared/business-pages/index.js';
import { pageRegistry } from '../../modules/core/shared/index.js';
import { linkCallsOf, registrationProblemsOf, routesOf, serverLinkCalls, strayPageRegistrations } from './page-links.js';

const file = 'modules/sample/server/sample.ts';
const routes = 'modules/sample/shared/page-routes.ts';
type PageSpec = Parameters<typeof pageRegistry.register>[0][string];

test('递出链接的调用：写死的页面和参数扫出来，变量页面、展开参数记不定', () => {
  const calls = linkCallsOf(
    file,
    [
      "import { pageHref, pageRegistry } from '../../core/shared/index.js';",
      "import { flowDocHref } from '../../flow/shared/index.js';",
      "export const a = pageHref('warehouse', { kind: 'finished', deliveries: true, doc: id, archived: false, record });",
      "export const b = pageHref(ready ? 'orders' : 'purchases');",
      'export const c = pageHref(page, { ...rest });',
      "export const d = pageHref('orders', { ...pageParams('orders', href), q });",
      "export const e = flowDocHref('delivery', id, row.archived);",
      'export const f = flowDocHref(kind, id);',
      "export const h = flowDocHref('arrival', id, true);",
      "export const g = pageRegistry.recordHref('task', id);",
    ].join('\n'),
  );
  assert.deepEqual(
    calls.map((c) => (c.via === 'pageHref' ? [c.via, c.page ?? '不定', c.params.join(','), !!c.unclear] : [c.via, c.kind ?? '不定', c.archived, !!c.unclear])),
    [
      ['pageHref', 'warehouse', 'kind=finished,deliveries=1,doc,record', false],
      ['pageHref', 'orders', '', false],
      ['pageHref', 'purchases', '', false],
      ['pageHref', '不定', '', true],
      ['pageHref', 'orders', 'q', true],
      ['flowDocHref', 'delivery', 'variable', false],
      ['flowDocHref', '不定', 'none', true],
      ['flowDocHref', 'arrival', 'fixed', false],
      ['recordHref', 'task', 'none', false],
    ],
  );
});

test('把链接函数当值传、换名引入或换个名字调用：扫不准直接报错', () => {
  for (const code of [
    "const make = pageHref;\nexport const x = make('orders');",
    "export const xs = ['orders'].map(pageHref);",
    'const reg = pageRegistry;\nexport const y = reg.recordHref(kind, 1);',
    "export const z = pageRegistry['recordHref']('task', 1);",
    // 复审：换名引入后调用原来静默漏掉（交回 []、不报错）
    "import { pageHref as href } from '../../core/shared/index.js';\nexport const a = href('orders', { order: 1 });",
    "import { flowDocHref as doc } from '../../flow/shared/index.js';\nexport const b = doc('task', 1);",
    "import { pageRegistry as reg } from '../../core/shared/index.js';\nexport const c = reg.recordHref('task', 1);",
    "export { pageHref as href } from '../../core/shared/index.js';",
    "import * as core from '../../core/shared/index.js';\nexport const d = core.pageHref('orders');",
    // 复审 2：整模块引入后用字符串下标、算出来的下标取，原来静默交回 []
    "import * as core from '../../core/shared/index.js';\nexport const e = core['pageHref']('orders');",
    "import * as core from '../../core/shared/index.js';\nexport const f = core['pageRegistry'].recordHref('task', 1);",
    "import * as flow from '../../flow/shared/index.js';\nconst key = 'flowDocHref';\nexport const g = flow[key]('task', 1);",
    "export const h = (await import('../../core/shared/index.js'))['pageHref']('orders');",
  ])
    assert.throws(() => linkCallsOf(file, code), /页面表扫不出/, code);
  // 和页面无关的整模块引入、下标不误报
  assert.deepEqual(linkCallsOf(file, "import * as schema from './schema.js';\nexport const t = schema[name];\nexport const u = row['page'];"), []);
});

test('页面登记文件：认得直接写的对象和本文件的常量，登记别处的对象、调两次都报错', () => {
  assert.deepEqual(routesOf(routes, "pageRegistry.register({ a: spec, 'b-c': spec }, { task: r });"), {
    file: routes,
    pages: ['a', 'b-c'],
    records: ['task'],
  });
  assert.deepEqual(routesOf(routes, 'const all = { a: spec } as const;\npageRegistry.register(all);').pages, ['a']);
  for (const code of [
    "import { all } from './elsewhere.js';\npageRegistry.register(all);",
    'pageRegistry.register({ ...more });',
    'pageRegistry.register({ a: spec });\npageRegistry.register({ b: spec });',
    'export const nothing = 1;',
  ])
    assert.throws(() => routesOf(routes, code), /pageRegistry\.register/, code);
});

test('页面只在各模块 shared/page-routes.ts 登记（web/pages.ts 是按需加载的页面入口，不登记页面）', () => {
  assert.deepEqual(strayPageRegistrations(), [], '把页面登记挪进所属模块的 shared/page-routes.ts');
});

test('页面登记的回归样例：别处登记、换名、解构、当值传都报出来（原来只按文字找 pageRegistry.register，换名的漏掉）', () => {
  const web = 'modules/sample/web/Sample.tsx';
  for (const code of [
    'pageRegistry.register({ a: spec });',
    "import { pageRegistry as reg } from '../../core/shared/index.js';\nreg.register({ a: spec });",
    'const { register } = pageRegistry;\nregister({ a: spec });',
    'const reg = pageRegistry.register;\nreg({ a: spec });',
    "import * as core from '../../core/shared/index.js';\ncore.pageRegistry.register({ a: spec });",
    'useRegistry(pageRegistry);',
  ])
    assert.equal(registrationProblemsOf(web, code).length, 1, code);
  // 复审 2：用字符串下标、算出来的下标取，原来静默交回 []
  for (const code of [
    "import * as core from '../../core/shared/index.js';\ncore['pageRegistry'].register({ a: spec });",
    "import * as core from '../../core/shared/index.js';\nconst key = 'pageRegistry';\ncore[key].register({ a: spec });",
    "import { pageRegistry } from '../../core/shared/index.js';\npageRegistry['register']({ a: spec });",
  ])
    assert.ok(registrationProblemsOf(web, code).length >= 1, code);
  assert.equal(registrationProblemsOf(routes, 'const reg = pageRegistry.register;\nreg({ a: spec });').length, 1);
  for (const [where, code] of [
    [routes, "import { pageRegistry } from '../../core/shared/index.js';\nconst { flag } = pageRegistry.params;\npageRegistry.register({ a: spec });"],
    [web, "import { pageRegistry } from '../../core/shared/index.js';\nconst href = pageRegistry.recordHref('task', 1);"],
    ['modules/sample/shared/index.ts', "export { pageRegistry } from './pages.js';"],
  ])
    assert.deepEqual(registrationProblemsOf(where, code), [], code);
});

test('页面引擎说得出每页每个参数收什么；真实的服务端链接全扫得出', () => {
  const orders = pageRegistry.describe().pages.find((p) => p.id === 'orders');
  assert.deepEqual(orders?.params.order, { kind: 'number' });
  assert.deepEqual(orders?.params.scope, { kind: 'choice', values: ['pending', 'all', 'archived'] });
  assert.ok(serverLinkCalls().length > 0, '一条服务端链接都没扫到，扫描失效');
});

test('页面读参数没经 pageRegistry.params 的解析器：describe 报错，不静默漏掉', async () => {
  // 只说明虚构页面、不登记：不碰全站共用的那张登记表（同组测试共用一个进程）
  const { text, flag } = pageRegistry.params;
  const spec = { title: '虚构', group: '系统', rank: 999 } as const;
  const ok: [string, PageSpec] = ['sample-ok', { ...spec, read: (p) => ({ q: text(p.get('q')), on: flag(p.get('on')) }) }];
  assert.deepEqual(pageRegistry.describe([ok]).pages[0].params, { q: { kind: 'text' }, on: { kind: 'flag' } });
  const bad: [string, PageSpec][] = [
    ['sample-raw', { ...spec, read: (p) => ({ q: text(p.get('q')), raw: p.get('raw') }) }],
    ['sample-renamed', { ...spec, read: (p) => ({ q: text(p.get('other')) }) }],
    ['sample-fixed', { ...spec, read: (p) => ({ q: text(p.get('q')), fixed: 'x' }) }],
  ];
  // 三处都报出来，读法对的那页不报
  assert.throws(() => pageRegistry.describe([ok, ...bad]), (e: unknown) => {
    const message = e instanceof Error ? e.message : '';
    return ['sample-raw', 'sample-renamed', 'sample-fixed'].every((id) => message.includes(`页面 ${id} 的查询参数认不出`)) && !message.includes('sample-ok');
  });
});
