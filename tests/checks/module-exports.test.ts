// 出口表：出口里没人用的名字、每个模块的出口个数，和 module-baseline/exports.json 比，只许变少（判定在 module-exports.ts）。
// - 拦什么：新加了没人用的导出；一个模块的出口个数变多；修好了没把基线改小。
// - 为什么：重写一个模块要守住的就是它的出口。
// - 被拦了先想什么办法：没人用的从出口里删掉（模块自己的文件直接引来源文件）；要新给别的模块一个名字，先看能不能用
//   已有的、或把几个只给一家用的合成一个。查谁在用什么看 docs/生成/出口表.md。
// - 例外登记在哪：没有例外清单；用户批准抬高的上限登记在 module-exports.ts 的 approvedRaises。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  baselinePath,
  baselineProblems,
  compareCounts,
  compareEntries,
  mainCommits,
  readBaseline,
  trustedAt,
  trustedProblems,
} from './module-baseline.js';
import { approvedRaises, exportCounts, exportFacts, exportMigrations, isExit, projectInput, unusedExports, type ExportFacts } from './module-exports.js';

const SALES = 'modules/sales/server/index.ts';
const PAGES = 'modules/finance/web/pages.ts';
/** 用 SALES 的别的模块里的虚构文件（业务总览） */
const USER = 'modules/overview/server/sample.ts';

/** 虚构的小项目：路径要用真有的出口文件，内容全是样例给的 */
function project(texts: Record<string, string>): ExportFacts {
  return exportFacts({
    files: Object.keys(texts),
    read: (f) => {
      assert.ok(f in texts, '样例里没给这个文件的内容：' + f);
      return texts[f];
    },
  });
}

const usedNames = (facts: ExportFacts) =>
  facts.exits.flatMap((e) => e.names.filter((n) => n.users.length).map((n) => n.name));

/** 一种引用写法：importer 引 SALES（导出 a、b、c、default） */
const takenBy = (text: string, importer = USER) => {
  const facts = project({ [SALES]: 'export const a = 1, b = 2, c = 3;\nexport default a;', [importer]: text });
  return { names: usedNames(facts), unclear: facts.unclear.map((u) => u.code) };
};

test('出口里没人用的名字和每个模块的出口个数只许变少（和基线比）', () => {
  const facts = exportFacts(projectInput());
  const working = readBaseline('exports');
  const trusted = mainCommits().map((m) => trustedAt(m, baselinePath('exports')));
  const problems = [
    ...baselineProblems('exports', unusedExports(facts), exportCounts(facts)),
    ...trustedProblems('exports', working, trusted, exportMigrations, approvedRaises),
  ];
  const unclear = facts.unclear.map((u) => u.file + ':' + u.line + ' → ' + u.target + '：' + u.code);
  assert.deepEqual(
    problems,
    [],
    '没人用的名字从出口里删掉（模块自己的文件直接引来源文件）；各出口被谁用见 docs/生成/出口表.md。' +
      (unclear.length ? '这几处看不出用了哪些名字，没算进使用，改成写明名字的引用：' + unclear.join('；') : ''),
  );
});

test('回归：新加一个没人用的导出被拦，出口个数变多被拦', () => {
  const user = "import { sales } from '../../sales/server/index.js';";
  const before = project({ [SALES]: "export { sales } from './service.js';", [USER]: user });
  const after = project({ [SALES]: "export { sales } from './service.js';\nexport const extra = 1;", [USER]: user });
  assert.deepEqual(unusedExports(before), []);
  assert.deepEqual(compareEntries(unusedExports(after), unusedExports(before)).fresh, [
    { module: '客户产品订单', file: SALES, line: 2, what: '没人用 extra' },
  ]);
  assert.deepEqual(compareCounts(exportCounts(after), exportCounts(before)).grown, ['客户产品订单：1 → 2']);
});

test('回归：模块自己经出口引自己的、只为加载的引用不算有人用；测试和脚本算', () => {
  const exit = 'export const a = 1;';
  const unused = ['没人用 a'];
  const cases: [importer: string, text: string, expected: string[]][] = [
    ['modules/sales/server/sample.ts', "import { a } from './index.js';", unused],
    ['modules/overview/server/sample.ts', "import '../../sales/server/index.js';", unused],
    ['modules/overview/server/sample.ts', "export const load = async () => { await import('../../sales/server/index.js'); };", unused],
    ['modules/overview/server/sample.ts', "await Promise.all([import('../../sales/server/index.js'), import('../../flow/server/index.js')]);", unused],
    // 写着路径的文字不是引用
    ['scripts/sample.mjs', "spawn('node', ['modules/sales/server/index.ts']);", unused],
    ['tests/business/sample.test.ts', "import { a } from '../../modules/sales/server/index.js';", []],
    ['scripts/sample.mjs', "const { a } = await import('../modules/sales/server/index.ts');", []],
  ];
  for (const [importer, text, expected] of cases) {
    const facts = project({ [SALES]: exit, [importer]: text });
    assert.deepEqual(unusedExports(facts).map((v) => v.what), expected, importer + '：' + text);
    assert.deepEqual(facts.unclear, [], importer + '：' + text);
  }
  const both = project({
    [SALES]: exit,
    'scripts/sample.mjs': "import { a } from '../modules/sales/server/index.ts';",
    'modules/overview/server/sample.ts': "import { a } from '../../sales/server/index.js';",
    'tests/business/sample.test.ts': "import { a } from '../../modules/sales/server/index.js';",
  });
  assert.deepEqual(both.exits[0].names, [{ name: 'a', line: 1, users: ['业务总览', '测试', '脚本'] }]);
});

test('回归：转手别的模块出口的名字算转手方用了，星号和具名一样；转出去的名字在转手方照样要有人用', () => {
  // 业务总览的出口转手客户产品订单的两个名字，下游是装配
  const forwarder = 'modules/overview/server/index.ts';
  const unused = (name: string) => ({ module: '业务总览', file: forwarder, line: 1, what: '没人用 ' + name });
  for (const line of ["export * from '../../sales/server/index.js';", "export { a, b } from '../../sales/server/index.js';"]) {
    const cases: [downstream: string, expected: string[]][] = [
      ["import { a } from '../modules/overview/server/index.js';", ['b']],
      ["import '../modules/overview/server/index.js';", ['a', 'b']],
    ];
    for (const [downstream, expected] of cases) {
      const facts = project({ [SALES]: 'export const a = 1, b = 2;', [forwarder]: line, 'server/sample.ts': downstream });
      assert.deepEqual(unusedExports(facts), expected.map(unused), line + downstream);
      const upstream = facts.exits.find((e) => e.file === SALES);
      assert.deepEqual(upstream?.names.map((n) => n.users), [['业务总览'], ['业务总览']], line + downstream);
      assert.deepEqual(facts.unclear, [], line + downstream);
    }
  }
});

test('回归：export * 转手的名字被本文件同名导出盖掉的，转出去的是本地的，不算用了来源的', () => {
  const forwarder = 'modules/overview/server/index.ts';
  const facts = project({
    [SALES]: 'export const a = 1, b = 2;',
    [forwarder]: "export * from '../../sales/server/index.js';\nexport const b = 3;",
    'server/sample.ts': "import { a, b } from '../modules/overview/server/index.js';",
  });
  assert.deepEqual(unusedExports(facts), [{ module: '客户产品订单', file: SALES, line: 1, what: '没人用 b' }]);
  assert.deepEqual(
    facts.exits.map((e) => [e.file, e.names.map((n) => n.users)]),
    [
      [forwarder, [['装配'], ['装配']]],
      [SALES, [['业务总览'], []]],
    ],
  );
});

test('回归：各种引用写法认得出取了哪些名字，不会悄悄当成全用', () => {
  const from = "'../../sales/server/index.js'";
  const cases: [text: string, names: string[]][] = [
    [`import { a, b as other } from ${from};`, ['a', 'b']],
    [`import type { a } from ${from};`, ['a']],
    [`import first, { b } from ${from};`, ['b', 'default']],
    [`export { a, c as other } from ${from};`, ['a', 'c']],
    [`export * from ${from};`, ['a', 'b', 'c']],
    [`import * as sales from ${from};\nsales.a(); sales['b']; type T = sales.c; const x = { sales: 1 }; y.sales;`, ['a', 'b', 'c']],
    [`import * as sales from ${from};\nconst { a, b: other } = sales; assert('c' in sales);`, ['a', 'b', 'c']],
    // 括号、as、!、satisfies、<T> 包一层不改变值
    [`import * as sales from ${from};\n(sales).a; (sales as Other).b; sales!.c;`, ['a', 'b', 'c']],
    [`import * as sales from ${from};\n((sales satisfies object))['a']; const { b } = <Other>sales; assert('c' in (sales));`, ['a', 'b', 'c']],
    [`const x = (await import(${from}) as Other).a;\nconst y = (await import(${from}))!.b;`, ['a', 'b']],
    // 里层同名的参数、变量遮住的那一段和这次引进来的无关
    [`import * as sales from ${from};\nsales.a; list.map((sales) => sales.b);`, ['a']],
    [`import * as sales from ${from};\nsales.a; list.map(({ sales }) => sales.b);\n{ const sales = other; sales.c; }`, ['a']],
    [
      `import * as sales from ${from};\nsales.a; for (const sales of list) sales.b;\ntry {} catch (sales) { sales.c; }\n` +
        'function f(x) { const { y: sales } = x; return sales.b; }',
      ['a'],
    ],
    [`const { a, b: other } = await import(${from});`, ['a', 'b']],
    [`const m = await import(${from});\nm.a; use(m.b);`, ['a', 'b']],
    [`const x = (await import(${from})).c;`, ['c']],
    [`const x = (await import(${from}))['b'];`, ['b']],
    [`import(${from}).then((m) => ({ default: m.a }));`, ['a']],
    [`import(${from}).then(({ b }) => b());`, ['b']],
    [`const Page = lazy(() => import(${from}));`, ['default']],
    [`const [{ a }, flow] = await Promise.all([import(${from}), import('../../flow/server/index.js')]);`, ['a']],
    [`type A = import(${from}).a;\ntype B = (typeof import(${from}))['b'];`, ['a', 'b']],
    [`const { c } = require(${from});`, ['c']],
    ["const path = '../../sales/server/index.js';\nconst { a } = await import(`../../sales/server/index.js`);", ['a']],
  ];
  for (const [text, names] of cases) assert.deepEqual(takenBy(text), { names, unclear: [] }, text);
  const lazyPage = project({
    [PAGES]: "export { default as FinancePages } from './FinancePages';",
    'src/sample.tsx': "export const P = lazy(() => import('../modules/finance/web/pages').then((m) => ({ default: m.FinancePages })));",
  });
  assert.deepEqual(lazyPage.exits[0].names, [{ name: 'FinancePages', line: 1, users: ['前端-装配'] }]);
});

test('回归：认不出取了哪些名字的写法列出来，不算有人用', () => {
  const from = "'../../sales/server/index.js'";
  const cases: [text: string, names: string[]][] = [
    [`import * as sales from ${from};\nuse(sales);`, []],
    [`import * as sales from ${from};\nsales.a; export { sales };`, ['a']],
    [`const { a, ...rest } = await import(${from});`, ['a']],
    [`import(${from}).then(use);`, []],
    [`export const load = () => import(${from});`, []],
    [`const pending = import(${from});`, []],
    [`import * as sales from ${from};\nuse({ sales });`, []],
    [`export * as space from ${from};`, []],
    // 目标是拼出来的：解析器认得引了谁，看不出取了什么
    [`const dir = '../../sales/server';\nconst m = await import(dir + '/index.js');`, []],
  ];
  for (const [text, names] of cases) {
    const found = takenBy(text);
    assert.deepEqual(found.names, names, text);
    assert.equal(found.unclear.length, 1, text + ' → ' + JSON.stringify(found.unclear));
  }
});

test('回归：出口的各种导出写法都算得到，export * 顺着展开', () => {
  const index = [
    "export { a, b as renamed } from './service.js';",
    "export type { T } from './service.js';",
    "export * from './orders.js';",
    "export * as space from './service.js';",
    'const local = 1;\nexport { local };',
    'export const one = 1, { two, three: third } = source;',
    'export function four() {}\nexport class Five {}\nexport type Six = number;\nexport interface Seven {}',
    'export enum Eight {}\nexport namespace Nine {}',
    'export default local;',
    'const hidden = 2;',
  ].join('\n');
  const facts = project({
    [SALES]: index,
    // 转出的目标内容不用读，export * 的才读
    'modules/sales/server/orders.ts': "export const starred = 1;\nexport default starred;\nexport * from './records.js';\nexport * from 'zod';",
    'modules/sales/server/records.ts': 'export const nested = 1;\nexport const one = 2;',
  });
  assert.deepEqual(
    facts.exits[0].names.map((n) => n.name),
    ['Eight', 'Five', 'Nine', 'Seven', 'Six', 'T', 'a', 'default', 'four', 'local', 'nested', 'one', 'renamed', 'space', 'starred', 'third', 'two'],
  );
  // export * 带来的记在出口里 export * 那一行；包里的展不开，列出来
  assert.deepEqual(
    facts.exits[0].names.filter((n) => ['nested', 'starred'].includes(n.name)).map((n) => n.line),
    [3, 3],
  );
  assert.deepEqual(facts.unclear.map((u) => u.file + ' ' + u.target), ['modules/sales/server/orders.ts zod']);
});

test('出口文件是别的模块能引的那几个：index.ts 和按需加载的入口', () => {
  const exits = [SALES, 'modules/finance-facts/server/index.ts', PAGES, 'modules/finance/web/related-pages.ts', 'modules/core/shared/index.ts'];
  // modules/core/shared/pages.ts 是页面地址册子，别的模块经 modules/core/shared/index.ts 拿
  const others = ['modules/core/shared/pages.ts', 'modules/core/schema/index.ts', 'server/index.ts', 'modules/sales/server/service.ts'];
  assert.deepEqual([...exits, ...others].filter(isExit), exits);
});
