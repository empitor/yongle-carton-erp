/**
 * 业务测试、夹具经模块出口引用别的模块。modules/<模块>/tests/ 可直接验证自己的实现。
 * test-entries 基线已清零，不许再有跨模块内部引用。优先走现有出口，单测模块实现的放进所属目录。
 * 结构和发布检查另守原有的模块范围，确需验证实现的数据和组件列明理由。
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { baselineProblems, compareEntries, followupBaseline } from './module-baseline.js';
import { finalModules, isEntry } from './module-map.js';
import { refsOf, testFiles } from './module-refs.js';
import { isBusinessTestSource, isCodeLoad, projectTestEntryViolations, testEntryViolations } from './module-test-refs.js';

type ModuleTests = { module: string; dir: string; own: { file: string; why: string }[] };

const structuralTests: ModuleTests[] = [
  {
    module: '前端-账号',
    dir: 'modules/accounts/web/',
    own: [],
  },
  {
    module: '前端-AI',
    dir: 'modules/ai/web/',
    own: [
      { file: 'tests/checks/ui-kit.test.ts', why: '渲染提示词编辑器核对各输入框的读屏名称' },
    ],
  },
  {
    module: '基础',
    dir: 'modules/core/server/',
    own: [
      { file: 'tests/checks/module-names.test.ts', why: '直接比对规则登记用的 serverModuleNames 和模块表' },
      { file: 'tests/release/maintenance.test.ts', why: '调用 snapshotForUpgrade 用真实命名和版本范围造升级前快照，验证维护命令' },
      { file: 'tests/release/patch-and-package.test.ts', why: '用 supportedDatabaseVersions 核对补丁和整包所支持的数据库版本' },
      { file: 'tests/checks/schema-constraints.test.ts', why: '直接测建表用的 CHECK 表达式，并核对各入口共用的约束错误提示' },
    ],
  },
  {
    module: '账号',
    dir: 'modules/accounts/server/',
    own: [],
  },
  {
    module: '客户产品订单',
    dir: 'modules/sales/server/',
    own: [],
  },
  {
    module: '采购库存',
    dir: 'modules/operations/server/',
    own: [
      { file: 'tests/checks/schema-constraints.test.ts', why: '比对建表的枚举和流水动作常量 stockMovementActions，这个常量只有测试用，进不了入口' },
    ],
  },
  {
    module: '单据流转',
    dir: 'modules/flow/server/',
    own: [
      { file: 'tests/checks/schema-constraints.test.ts', why: '比对建表的原件种类枚举和 flowSourceKinds，这个常量只有测试要，进不了入口' },
    ],
  },
  { module: '财务取数', dir: 'modules/finance-facts/server/', own: [] },
  {
    module: '财务',
    dir: 'modules/finance/server/',
    own: [
      { file: 'tests/checks/schema-constraints.test.ts', why: '比对建表的财务枚举和 base/stored-values 的常量清单，入口不导出' },
    ],
  },
  { module: '共用-删除归档', dir: 'modules/lifecycle/shared/', own: [] },
  { module: '共用-客户产品订单', dir: 'modules/sales/shared/', own: [] },
  { module: '共用-采购库存', dir: 'modules/operations/shared/', own: [] },
  { module: '共用-单据流转', dir: 'modules/flow/shared/', own: [] },
  { module: '共用-业务总览', dir: 'modules/overview/shared/', own: [] },
  { module: '前端-装配', dir: 'shared/business-management/', own: [] },
];

/** 模块目录第二段的头一截（如 operations、shared/business-management/ 的 business）：文字里出现它才可能引到这个模块 */
const dirName = (dir: string) => (dir.split('/').filter(Boolean)[1] ?? dir).split('-')[0];
const matchesDir = (file: string, dir: string) =>
  file.startsWith(dir) || dir.endsWith('/server/') && file.startsWith(dir.replace(/server\/$/, 'schema/'));

/**
 * 测试文件 f（内容 text，不给就读文件）里绕过入口直接引模块内部的地方。
 * 加载目标看不出来的动态加载（import(变量)、带变量的模板字符串、require(变量)）：加载的文字或整个文件里出现模块目录
 * （如 modules/operations/server/）就算可能绕过入口，也报，改成写明路径的字面量走 index.ts。
 */
function violations(f: string, text: string = readFileSync(f, 'utf8')) {
  const refs = refsOf(f, text).filter((r) => isCodeLoad(r));
  return structuralTests.flatMap(({ module, dir, own }) => {
    if (own.some((o) => o.file === f)) return [];
    const inner = refs
      .filter((r) => r.target && matchesDir(r.target, dir) && !isEntry(r.target))
      .map((r) => f + ':' + r.line + ' 引了 ' + r.target + '：测试引' + module + '只走 ' + dir + 'index.ts；是本模块自己的测试登记进 structuralTests 并写明原因');
    const hidden = refs
      .filter((r) => r.unresolved !== undefined && (r.unresolved.includes(dirName(dir)) || text.includes(dir)))
      .map((r) => f + ':' + r.line + ' 的 ' + r.how + '（' + r.unresolved + '）看不出加载哪个文件，可能绕过' + module + '的入口：改成写明路径的字面量，只引 ' + dir + 'index.ts');
    return [...inner, ...hidden];
  });
}

/** import(…)、require(…) 里不是一个写死的字符串（拼接、模板、变量）：目标可能看不出来 */
const dynamicLoad = /\b(?:import|require)\s*\(\s*(?!(['"])[^'"`]*\1\s*\))/;
/**
 * 要解析的文件（全量解析 tests/ 太慢）：文字里出现模块路径且指向非入口文件（如 modules/core/server/storage），
 * 或者有看不出目标的动态加载并出现模块目录名。只引 index.js 或 modules/core/shared/ 的文件跳过。
 */
const moduleMatchers = structuralTests.map(({ dir }) => ({ dir, name: dirName(dir), inner: new RegExp(dir + '(?!index\\.)') }));
const mayRefer = (text: string) => {
  const hasDynamic = dynamicLoad.test(text);
  return moduleMatchers.some(({ dir, name, inner }) => (text.includes(dir) && inner.test(text)) || (hasDynamic && text.includes(name)));
};

test('结构和发布检查沿用原有的模块入口规则', () => {
  const found = testFiles.filter((file) => !isBusinessTestSource(file))
    .flatMap((f) => {
      const text = readFileSync(f, 'utf8');
      return mayRefer(text) ? violations(f, text) : [];
    });
  assert.deepEqual(found, []);
});

test('结构和发布检查的内部引用登记都还需要且注明了理由', () => {
  for (const { module, dir, own } of structuralTests)
    for (const { file, why } of own) {
      assert.ok(existsSync(file), module + '的本模块测试 ' + file + ' 已经没有了，删掉这条登记');
      assert.ok(why.trim(), file + ' 没写原因');
      const inner = refsOf(file).filter((r) => isCodeLoad(r) && r.target && matchesDir(r.target, dir) && !isEntry(r.target));
      assert.ok(inner.length, file + ' 已经只走 ' + dir + 'index.ts，删掉这条登记');
    }
});

test('业务测试和夹具跨模块只走对外出口，直接引用内部的存量只能减少', () => {
  assert.deepEqual(baselineProblems(followupBaseline.testEntries, projectTestEntryViolations()), []);
});

test('每个终态模块都允许自己的测试验证内部，外部测试引用同一个文件报错', () => {
  for (const { paths, name } of finalModules) {
    const root = paths[0];
    if (!root.startsWith('modules/')) continue;
    const target = root + '内部样例.ts';
    const ownTest = root.replace(/server\/$/, 'tests/样例.test.ts');
    const ref = { how: 'import', line: 1, spec: './内部样例.js', target, typeOnly: true } as const;
    assert.deepEqual(testEntryViolations(ownTest, [ref]), []);
    const found = testEntryViolations('tests/business/样例.test.ts', [ref]);
    assert.deepEqual(found.map((v) => v.module), [name]);
  }
});

test('静态、动态和类型引用都查，走出口则放行', () => {
  const file = 'tests/business/样例.test.ts';
  const text = [
    "import { OperationsService } from '../../modules/operations/server/index.js';",
    "export { insertMovement } from '../../modules/operations/server/ledger/ledger.js';",
    "const orders = require('../../modules/operations/server/batches/batches.js');",
    "const stock = import('../../modules/operations/server/stock/stock-items.js');",
    "import type { RecordIds } from '../../modules/operations/server/ledger/record-scope.js';",
    "export const guide = (name: string) => import('../../modules/system/server/' + name);",
    "export const load = (area: string) => import('../../modules/operations/' + area + '/ledger/ledger.js');",
    "export const fragmented = (area: string) => import('../../modules/' + 'operations/' + area + '/ledger/ledger.js');",
  ].join('\n');
  const found = testEntryViolations(file, refsOf(file, text), text);
  assert.deepEqual(found.map(({ line, module }) => [line, module]), [
    [2, '采购库存'], [3, '采购库存'], [4, '采购库存'], [5, '采购库存'], [6, '系统资料'], [7, '采购库存'], [8, '采购库存'],
  ]);
  assert.equal(compareEntries(found, found.slice(0, -1)).fresh.length, 1, '新增的内部依赖会报错');
  assert.equal(compareEntries(found.slice(1), found).gone.length, 1, '修复后要删旧条目');
});

test('结构检查能验证需要比对的内部实现，未登记的内部引用仍报错', () => {
  const ddl = "import { stockMovementActions } from '../../modules/operations/server/ledger/ledger.js';";
  assert.equal(violations('tests/checks/schema-constraints.test.ts', ddl).length, 0);
  assert.equal(violations('tests/checks/样例.test.ts', ddl).length, 1);
});
