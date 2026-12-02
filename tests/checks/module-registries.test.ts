// 下层登记口子：自动发现模块出口（index.ts 与按需加载入口）的登记函数与登记对象方法，
// 核对与 moduleRegistries 一致、无重复键/错误定义路径/无法静态判定的导出、全项目有人调用、白名单 notRegistry 没有过期（判定在 module-registries.ts）。
// - 拦什么：未入清单、不存在、重复、路径错误、无人调用的登记口子，无法静态判定的导出、登记方法改写，以及过期的 notRegistry 例外。
// - 为什么：下层模块用登记口子把扩展反转给上层，清单与调用方由代码扫描守住，防私留暗口子与过时文档。
// - 被拦了先想什么办法：新增登记口子补进 moduleRegistries 并跑 npm run docs:gen；业务动作函数登记进 notRegistry。
// - 例外登记在哪：tests/checks/module-registries.ts 的 notRegistry（过期就失败）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { projectRegistryScan, scanRegistries, type NotRegistry, type RegistryEntry, type RegistryScan } from './module-registries.js';

/** 喂虚构文件跑一次扫描，不碰真实仓库 */
function scanVirtual(texts: Record<string, string>, registries: readonly RegistryEntry[] = [], notRegistryList: readonly NotRegistry[] = []): RegistryScan {
  return scanRegistries({
    files: Object.keys(texts),
    read: (f) => { assert.ok(f in texts, '样例里没给这个文件的内容：' + f); return texts[f]; },
    registries,
    notRegistry: notRegistryList,
  });
}

const reg = (owner: string, file: string, symbol: string): RegistryEntry => ({ owner, file, symbol, what: '测试口子', whenMissing: '报错' });

test('全项目下层登记口子与清单一致，没有暗口子、过期项、重复键、错误路径、无法判定项、无人调用项和过期例外', () => {
  const result = projectRegistryScan();
  assert.deepEqual(result.unlisted.map((u) => `${u.owner} ${u.symbol}（${u.file}:${u.line}，入口 ${u.entry}）`), [], '发现未登记进 tests/checks/module-registries.ts 的下层登记口子（若为业务动作函数请记入 notRegistry）');
  assert.deepEqual(result.missing.map((m) => `${m.owner} ${m.symbol}（${m.file}）`), [], 'tests/checks/module-registries.ts 清单里的口子在代码出口里已不存在，请更新清单');
  assert.deepEqual(result.duplicateEntries.map((d) => `${d.owner} ${d.symbol}（${d.file}）`), [], 'tests/checks/module-registries.ts 清单里有重复的 (owner, symbol) 条目，请去重');
  assert.deepEqual(result.wrongFiles.map((w) => `${w.entry.owner} ${w.entry.symbol}（清单 ${w.entry.file}，实际 ${w.actualFile}）`), [], 'tests/checks/module-registries.ts 清单里手填的 file 与真实定义文件不一致，请修正');
  assert.deepEqual(result.unclear.map((u) => `${u.file}:${u.line} ${u.symbol}（${u.reason}）`), [], '登记口子存在无法静态判定的导出或方法改写，请修正报错位置');
  assert.deepEqual(result.unused.map((u) => `${u.owner} ${u.symbol}（${u.file}）`), [], '登记口子在全项目模块代码里没有任何调用方，请清理死口子或补接调用方');
  assert.deepEqual(result.staleNotRegistry.map((s) => `${s.file} ${s.symbol}`), [], 'tests/checks/module-registries.ts 的 notRegistry 有已失效的例外，请删掉');
});

test('回归：代码新增未登记的 register 函数或对象 register 方法会被拦进 unlisted', () => {
  const result = scanVirtual({
    'modules/core/server/index.ts': "export { registerFoo, registeredItems, fooRegistry, frozenRegistry } from './reg.js';\nexport type { RegisterType } from './reg.js';",
    'modules/core/server/reg.ts': [
      'export type RegisterType = { id: number };',
      'export function registerFoo() {}',
      'export function registeredItems() { return []; }',
      'export const fooRegistry = { registerBar() {}, readItem() {} };',
      'export const frozenRegistry = Object.freeze({ register() {}, helper() {} });',
    ].join('\n'),
  });
  assert.deepEqual(
    result.unlisted.map((u) => `${u.owner}:${u.symbol}@${u.file}`),
    ['基础:registerFoo@modules/core/server/reg.ts', '基础:fooRegistry.registerBar@modules/core/server/reg.ts', '基础:frozenRegistry.register@modules/core/server/reg.ts'],
  );
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.unused, []);
  assert.deepEqual(result.unclear, []);
});

test('回归：按需加载入口（pages.ts 与 lazyEntries）导出的登记口子同样会被扫描发现', () => {
  const result = scanVirtual({
    'modules/finance/web/pages.ts': 'export function registerFinanceWidget() {}',
    'modules/finance/web/related-pages.ts': 'export const relatedRegistry = { registerPanel() {} };',
    'modules/core/shared/pages.ts': 'export function registerInternalOnly() {}',
  });
  assert.deepEqual(
    result.unlisted.map((u) => `${u.owner}:${u.symbol}@${u.entry}`),
    ['前端-财务:registerFinanceWidget@modules/finance/web/pages.ts', '前端-财务:relatedRegistry.registerPanel@modules/finance/web/related-pages.ts'],
  );
  assert.deepEqual(result.unclear, []);
});

test('回归：export * as ns 命名空间重导出可发现直接与嵌套成员（含 default、嵌套 export * as、对象成员）并统计调用', () => {
  const registries = [
    reg('基础', 'modules/core/server/things.ts', 'thingRegistry.registerThing'),
    reg('基础', 'modules/core/server/things.ts', 'thingRegistry.register'),
    reg('基础', 'modules/core/server/slots.ts', 'reg.default.registerReal'),
    reg('基础', 'modules/core/server/inner.ts', 'reg.impl.registerReal'),
    reg('基础', 'modules/core/server/slots.ts', 'reg.sub.registerReal'),
  ];
  const ok = scanVirtual(
    {
      'modules/core/server/index.ts': "export * as thingRegistry from './things.js';\nexport * as reg from './slots.js';",
      'modules/core/server/things.ts': 'export function registerThing() {}\nexport const register = () => {};\nexport const registerCount = 42;\nexport const helper = () => {};',
      'modules/core/server/slots.ts': "export default { registerReal() {} };\nexport * as impl from './inner.js';\nexport const sub = { registerReal() {} };",
      'modules/core/server/inner.ts': 'export function registerReal() {}',
      'modules/sales/server/use-a.ts': "import { thingRegistry, reg } from '../../core/server/index.js';\nthingRegistry.registerThing();\nreg.default.registerReal();\nreg.impl.registerReal();",
      'modules/operations/server/use-b.ts': "import { thingRegistry, reg } from '../../core/server/index.js';\nconst { register } = thingRegistry;\nregister();\nconst { sub } = reg;\nsub.registerReal();",
    },
    registries,
  );
  assert.deepEqual(ok.unlisted, []);
  assert.deepEqual(ok.missing, []);
  assert.deepEqual(ok.unused, []);
  assert.deepEqual(ok.wrongFiles, []);
  assert.deepEqual(ok.unclear, []);
  assert.deepEqual(ok.items.map((i) => [i.symbol, i.callers]), [
    ['thingRegistry.registerThing', ['客户产品订单']],
    ['thingRegistry.register', ['采购库存']],
    ['reg.default.registerReal', ['客户产品订单']],
    ['reg.impl.registerReal', ['客户产品订单']],
    ['reg.sub.registerReal', ['采购库存']],
  ]);

  const unlistedNested = scanVirtual({
    'modules/core/server/index.ts': "export * as reg from './slots.js';",
    'modules/core/server/slots.ts': "export default { registerReal() {} };\nexport * as impl from './inner.js';\nexport const sub = { registerReal() {} };",
    'modules/core/server/inner.ts': 'export function registerReal() {}',
  });
  assert.deepEqual(unlistedNested.unclear, []);
  assert.deepEqual(unlistedNested.unlisted.map((u) => `${u.symbol}@${u.file}`), [
    'reg.impl.registerReal@modules/core/server/inner.ts',
    'reg.default.registerReal@modules/core/server/slots.ts',
    'reg.sub.registerReal@modules/core/server/slots.ts',
  ]);

  const bad = scanVirtual({
    'modules/core/server/index.ts': "export * as extRegistry from 'unknown-pkg';\nexport * as nestedBad from './slots.js';",
    'modules/core/server/slots.ts': "export * as ext from 'unknown-pkg';\nfunction makeObj() { return {}; }\nexport default { ...makeObj() };",
  });
  assert.deepEqual(bad.unclear.map((u) => u.symbol), ['extRegistry', 'nestedBad.ext', 'nestedBad.default']);
});

test('回归：本地变量间接导出、对象展开（本地/跨文件/命名空间与后写覆盖）可追踪，动态展开进 unclear', () => {
  const ok = scanVirtual({
    'modules/core/server/index.ts': "export { aliasRegistry, spreadRegistry, nsSpreadRegistry, overrideRegistry } from './reg.js';",
    'modules/core/server/base.ts': 'export const baseObj = { registerFromBase() {} };',
    'modules/core/server/ns-methods.ts': 'export function registerFromNs() {}\nexport const registerIgnored = "nope";',
    'modules/core/server/reg.ts': [
      "import { baseObj } from './base.js';",
      "import * as ns from './ns-methods.js';",
      'const raw = { registerAlias() {} };',
      'const mid = raw;',
      'export const aliasRegistry = mid;',
      'export const spreadRegistry = { ...baseObj, ...raw };',
      'export const nsSpreadRegistry = { ...ns };',
      'export const overrideRegistry = { ...raw, registerAlias: 42, registerAdded() {} };',
    ].join('\n'),
  });
  assert.deepEqual(ok.unclear, []);
  assert.deepEqual(ok.unlisted.map((u) => `${u.symbol}@${u.file}`), [
    'spreadRegistry.registerFromBase@modules/core/server/base.ts',
    'nsSpreadRegistry.registerFromNs@modules/core/server/ns-methods.ts',
    'aliasRegistry.registerAlias@modules/core/server/reg.ts',
    'spreadRegistry.registerAlias@modules/core/server/reg.ts',
    'overrideRegistry.registerAdded@modules/core/server/reg.ts',
  ]);

  const dyn = scanVirtual({
    'modules/core/server/index.ts': 'function makeObj() { return {}; }\nconst built = makeObj();\nexport const dynRegistry = { ...makeObj() };\nexport const dynRefRegistry = { ...built };',
  });
  assert.deepEqual(dyn.unclear.map((u) => u.symbol), ['dynRegistry', 'dynRefRegistry']);
});

test('回归：可变绑定（let/var）参与导出/展开/属性一律进 unclear，解构声明导出可静态追踪或进 unclear', () => {
  const mutable = scanVirtual({
    'modules/core/server/index.ts': [
      'let extra: { registerThing?: () => void } = {};',
      'extra = { registerThing() {} };',
      'export const reg = { ...extra };',
      'export let directMut = {};',
      'let exportedMut = {};',
      'export { exportedMut };',
      'var propMut: unknown = 42;',
      'export const propReg = { registerThing: propMut };',
    ].join('\n'),
  });
  assert.deepEqual(mutable.unclear.map((u) => u.symbol), [
    'reg', 'directMut', 'exportedMut', 'propReg.registerThing',
  ]);

  const destruct = scanVirtual({
    'modules/core/server/index.ts': [
      "import { srcObj } from './src.js';",
      'const { registerThing: add } = srcObj;',
      'export { add as registerThing };',
      'export const { registerDirect, registerNum } = srcObj;',
      'const pair = [() => {}, "ignored"] as const;',
      'export const [registerFromArr, plainStr] = pair;',
    ].join('\n'),
    'modules/core/server/src.ts': 'export const srcObj = { registerThing() {}, registerDirect() {}, registerNum: 42 };',
  });
  assert.deepEqual(destruct.unclear, []);
  assert.deepEqual(destruct.unlisted.map((u) => `${u.symbol}@${u.file}`), [
    'registerFromArr@modules/core/server/index.ts',
    'registerDirect@modules/core/server/src.ts',
    'registerThing@modules/core/server/src.ts',
  ]);

  const unclearDestruct = scanVirtual({
    'modules/core/server/index.ts': [
      'function makeObj() { return {}; }',
      'function makeArr(): unknown[] { return []; }',
      'const base = { registerA() {}, registerB() {} };',
      'let { registerA } = base;',
      'export { registerA };',
      'export const { registerDyn } = makeObj();',
      'export const { registerB = () => {} } = base;',
      'export const { ...restObj } = base;',
      'export const [registerArr] = makeArr();',
    ].join('\n'),
  });
  assert.deepEqual(unclearDestruct.unclear.map((u) => u.symbol), ['registerA', 'registerDyn', 'registerB', 'restObj', 'registerArr']);
});

test('回归：动态下标与动态计算属性名参与导出进 unclear，const 静态键可正常追踪发现', () => {
  const probeA = scanVirtual({
    'modules/core/server/index.ts': [
      'const obj = { empty: {}, inner: { registerThing() {} } };',
      "let key: keyof typeof obj = 'empty';",
      "key = 'inner';",
      'export const reg = obj[key];',
      'const make = () => obj;',
      'const made = make();',
      'export const fromCall = make()[key], fromAlias = made[key];',
    ].join('\n'),
  });
  assert.deepEqual(probeA.unclear.map((u) => u.symbol), ['reg', 'fromAlias', 'fromCall']);
  for (const u of probeA.unclear) assert.match(u.reason, /动态下标访问无法静态确定/);

  for (const binding of [
    "let key = 'other'; key = 'registerThing';",
    "const [key = 'x'] = 'other';",
    "declare const dyn: string; const { [dyn]: key } = 'other' as any;",
  ]) {
    const source = 'const obj = { other: {} };\nexport const indexed = obj[key];';
    const result = scanVirtual({ 'modules/core/server/index.ts': `${binding}\n${source}\nexport const reg = { [key]() {} };` });
    assert.deepEqual(result.unclear.map((u) => u.symbol), ['indexed', 'reg'], binding);
    assert.match(result.unclear[0].reason, /动态下标访问无法静态确定/);
    assert.match(result.unclear[1].reason, /动态计算属性名无法静态确定/);
  }

  const staticOk = scanVirtual({
    'modules/core/server/index.ts': [
      "const kInner = 'inner' as const;",
      "const kFn = 'registerThing' as const;",
      'const obj = { empty: {}, inner: { [kFn]() {} } };',
      'export const reg = obj[kInner];',
    ].join('\n'),
  });
  assert.deepEqual(staticOk.unclear, []);
  assert.deepEqual(staticOk.unlisted.map((u) => `${u.symbol}@${u.file}`), ['reg.registerThing@modules/core/server/index.ts']);
});

test('回归：非函数常量值不当作登记口子，函数与调用返回值仍按登记口子识别', () => {
  const result = scanVirtual({
    'modules/core/server/index.ts': [
      'function makeRegistrar() { return () => {}; }',
      'const numConst = 42;',
      'export const registerNum = 42, registerAliasNum = numConst, registerStr = "abc", registerBool = true;',
      'export const registerNull = null, registerUndef = undefined, registerTpl = `hello ${numConst}`;',
      'export const registerArr = [1, 2], registerPlainObj = { a: 1 }, registerRegex = /abc/;',
      'export class registerClass {}',
      'export enum registerEnum { A = 1 }',
      'export const registerFromFactory = makeRegistrar(), registerArrow = () => {}, registerExpr = function () {};',
      'export function registerDecl() {}',
      'export const mixedRegistry = { registerNum: 42, registerGood() {}, registerFactory: makeRegistrar() };',
    ].join('\n'),
  });
  assert.deepEqual(result.unclear, []);
  assert.deepEqual(result.unlisted.map((u) => u.symbol), [
    'registerArrow', 'registerExpr', 'registerFromFactory', 'registerDecl', 'mixedRegistry.registerFactory', 'mixedRegistry.registerGood',
  ]);
});

test('回归：可改写 let/var 别名及被覆写/删除的方法调用不计入调用；动态 await import() 计入调用', () => {
  const registries = [
    ...['registerThing', 'regA.registerItem', 'regB.registerItem', 'regC.registerItem', 'regD.registerItem', 'regE.registerItem'].map((s) => reg('基础', 'modules/core/server/reg.ts', s)),
    ...['registerDynMod', 'registerDynDestruct', 'registerDynInline', 'registerDynLet'].map((s) => reg('前端-财务', 'modules/finance/web/pages.ts', s)),
  ];
  const result = scanVirtual(
    {
      'modules/core/server/index.ts': "export { registerThing, regA, regB, regC, regD, regE } from './reg.js';",
      'modules/core/server/reg.ts': ['export function registerThing() {}', ...['A', 'B', 'C', 'D', 'E'].map((k) => `export const reg${k} = { registerItem() {} };`)].join('\n'),
      'modules/operations/server/global.ts': "import { regC } from '../../core/server/index.js';\ndeclare global { var Object: any }",
      'modules/sales/server/mut.ts': [
        "import { registerThing, regA, regB, regC, regD, regE } from '../../core/server/index.js';",
        'declare global { var Reflect: any }',
        'let call = registerThing; call = () => {}; call();',
        'var call2 = registerThing; call2 = () => {}; call2();',
        'const aliasA = regA; aliasA.registerItem = () => {}; aliasA.registerItem();',
        'const aliasB = regB; delete (aliasB as { registerItem?: () => void }).registerItem; aliasB.registerItem();',
        'Object.assign(regC, { registerItem() {} }); regC.registerItem();',
        "Object.defineProperty(regD, 'registerItem', { value: () => {} }); regD.registerItem();",
        "Reflect.set(regE, 'registerItem', () => {}); regE.registerItem();",
      ].join('\n'),
      'modules/finance/web/pages.ts': ['registerDynMod', 'registerDynDestruct', 'registerDynInline', 'registerDynLet'].map((f) => `export function ${f}() {}`).join('\n'),
      'modules/sales/web/loader.ts': [
        'export async function load() {',
        "  const mod = await import('../../finance/web/pages.js'); mod.registerDynMod();",
        "  const { registerDynDestruct } = await import('../../finance/web/pages.js'); registerDynDestruct();",
        "  (await import('../../finance/web/pages.js')).registerDynInline();",
        "  let fake = await import('../../finance/web/pages.js'); fake = { registerDynLet() {} } as typeof fake; fake.registerDynLet();",
        '}',
      ].join('\n'),
    },
    registries,
  );
  assert.deepEqual(result.unlisted, []);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.unclear.map((u) => u.symbol), ['regA.registerItem', 'regB.registerItem', 'regC.registerItem', 'regD.registerItem', 'regE.registerItem']);
  assert.deepEqual(result.unused.map((u) => u.symbol), [
    'registerThing', 'regA.registerItem', 'regB.registerItem', 'regC.registerItem', 'regD.registerItem', 'regE.registerItem', 'registerDynLet',
  ]);
  assert.deepEqual(
    result.items.filter((i) => i.owner === '前端-财务').map((i) => [i.symbol, i.callers]),
    [['registerDynMod', ['前端-客户产品订单']], ['registerDynDestruct', ['前端-客户产品订单']], ['registerDynInline', ['前端-客户产品订单']], ['registerDynLet', []]],
  );
});

test('回归：改写登记方法一律报告，静态写入无关属性仍能识别登记调用', () => {
  const baseFiles = { 'modules/core/server/index.ts': 'export const reg = { registerThing() {}, other: 0 };' };
  const listed = [reg('基础', 'modules/core/server/index.ts', 'reg.registerThing')];
  const runCase = (useCode: string) =>
    scanVirtual({ ...baseFiles, 'modules/sales/server/use.ts': `import { reg } from '../../core/server/index.js';\nconst alias = reg;\n${useCode}` }, listed);

  const mutations = [
    "const key = 'registerThing' as const; alias[key] = () => {}; alias.registerThing();",
    'run(); alias.registerThing(); function run() { alias.registerThing = () => {}; }',
    'alias.registerThing(); alias.registerThing = () => {};',
    '(alias.registerThing = () => {}, alias.registerThing());',
    'const original = alias.registerThing; alias.registerThing = () => {}; original();',
    'const copy = Object.assign(alias, {}); copy.registerThing = () => {}; alias.registerThing();',
    'Object.assign(Object.assign(alias, { other: 1 }), {}).registerThing = () => {};',
    'function run() { alias.registerThing(); } alias.registerThing = () => {}; run();',
    'for (let i = 0; i < 2; i++) { alias.registerThing(); alias.registerThing = () => {}; }',
    "let dyn = 'other'; (alias as Record<string, unknown>)[dyn] = () => {}; alias.registerThing();",
    'const patch = { other: 1 }; Object.assign(alias, { ...patch }); alias.registerThing();',
    'const patch = { other: 1 }; Object.assign(alias, patch); alias.registerThing();',
    "Reflect.defineProperty(alias, 'registerThing', { value: () => {} }); alias.registerThing();",
    "Reflect.deleteProperty(alias, 'registerThing'); alias.registerThing();",
  ];
  for (const code of mutations) {
    const result = runCase(code);
    assert.deepEqual(result.unclear.map((u) => [u.file, u.line, u.symbol]),
      [['modules/sales/server/use.ts', 3, 'reg.registerThing']], code);
    assert.match(result.unclear[0].reason, /登记口子方法/);
    assert.deepEqual(result.unused, listed, code);
  }
  for (const code of [
    'Object.assign(alias, { other: 1 });',
    "Object.defineProperty(alias, 'other', { value: 1 });",
    'Object.defineProperties(alias, { other: { value: 1 } });',
    "Reflect.set(alias, 'other', 2); alias.other = 1;",
    'const Object = { assign: () => ({}) }; Object.assign(alias, { registerThing() {} });',
  ]) {
    const result = runCase(`${code} alias.registerThing();`);
    assert.deepEqual(result.unclear, [], code);
    assert.deepEqual(result.items[0].callers, ['客户产品订单'], code);
  }
});

test('回归：同一模块两个出口各自定义同名登记口子绝不互相掩盖且调用方彼此隔离；同一定义双出口重导出正常合并', () => {
  const listedIndex = [reg('前端-财务', 'modules/finance/web/index.ts', 'registerThing')];
  const twoDefs = {
    'modules/finance/web/index.ts': 'export function registerThing() {}',
    'modules/finance/web/pages.ts': 'export function registerThing() {}',
    'modules/sales/web/use-index.ts': "import { registerThing } from '../../finance/web/index.js';\nregisterThing();",
  };
  const hitA = scanVirtual(twoDefs, listedIndex);
  assert.deepEqual(hitA.unlisted.map((u) => `${u.owner}:${u.symbol}@${u.file}`), ['前端-财务:registerThing@modules/finance/web/pages.ts']);
  assert.deepEqual(hitA.wrongFiles, []);
  assert.deepEqual(hitA.unused, []);

  const hitB = scanVirtual({
    'modules/finance/web/index.ts': 'export function registerThing() {}',
    'modules/finance/web/pages.ts': 'export function registerThing() {}',
    'modules/sales/web/use-pages.ts': "import { registerThing } from '../../finance/web/pages.js';\nregisterThing();",
  }, listedIndex);
  assert.deepEqual(hitB.unlisted.map((u) => `${u.owner}:${u.symbol}@${u.file}`), ['前端-财务:registerThing@modules/finance/web/pages.ts']);
  assert.deepEqual(hitB.unused.map((u) => u.file), ['modules/finance/web/index.ts']);

  // 清单路径两边都不匹配：wrongFiles 报错同时第二处独立定义依然进 unlisted
  const wrongEntry = reg('前端-财务', 'modules/finance/web/wrong.ts', 'registerThing');
  const hitC = scanVirtual(twoDefs, [wrongEntry]);
  assert.deepEqual(hitC.wrongFiles, [{ entry: wrongEntry, actualFile: 'modules/finance/web/index.ts' }]);
  assert.deepEqual(hitC.unlisted.map((u) => u.file), ['modules/finance/web/pages.ts']);

  // 两个出口重导出同一定义文件：合并为一条且两侧调用方汇总
  const shared = scanVirtual(
    {
      'modules/finance/web/index.ts': "export { registerShared } from './shared-reg.js';",
      'modules/finance/web/pages.ts': "export { registerShared } from './shared-reg.js';",
      'modules/finance/web/shared-reg.ts': 'export function registerShared() {}',
      'modules/sales/web/a.ts': "import { registerShared } from '../../finance/web/index.js';\nregisterShared();",
      'modules/inbox/web/b.ts': "import { registerShared } from '../../finance/web/pages.js';\nregisterShared();",
    },
    [reg('前端-财务', 'modules/finance/web/shared-reg.ts', 'registerShared')],
  );
  assert.deepEqual(shared.unlisted, []);
  assert.deepEqual(shared.wrongFiles, []);
  assert.deepEqual(shared.unused, []);
  assert.deepEqual(shared.items[0].callers, ['前端-客户产品订单', '前端-收件箱']);
});

test('回归：同模块重命名导出自调（函数与对象）能正确识别，且不污染跨文件同名导入', () => {
  const registries = [reg('基础', 'modules/core/server/reg.ts', 'registerThing'), reg('基础', 'modules/core/server/reg.ts', 'myRegistry.registerX')];
  const selfCalled = scanVirtual(
    {
      'modules/core/server/index.ts': "export { registerThing, myRegistry } from './reg.js';",
      'modules/core/server/reg.ts': 'function add() {}\nconst obj = { registerX() {} };\nexport { add as registerThing, obj as myRegistry };\nadd();\nobj.registerX();',
    },
    registries,
  );
  assert.deepEqual(selfCalled.unused, []);
  assert.deepEqual(selfCalled.items.map((i) => [i.symbol, i.callers]), [['registerThing', ['基础']], ['myRegistry.registerX', ['基础']]]);

  const noPollution = scanVirtual(
    {
      'modules/core/server/index.ts': "export { registerThing, myRegistry } from './reg.js';",
      'modules/core/server/reg.ts': [
        'function add() {}', 'function unrelated() {}',
        'const obj = { registerX() {} };', 'const otherObj = { registerX() {} };',
        'export { add as registerThing, unrelated as add, obj as myRegistry, otherObj as obj };',
      ].join('\n'),
      'modules/sales/server/other.ts': "import { add, obj } from '../core/reg.js';\nadd();\nobj.registerX();",
    },
    registries,
  );
  assert.deepEqual(noPollution.unused.map((u) => u.symbol), ['registerThing', 'myRegistry.registerX']);
});

test('回归：清单重复条目、错误文件路径、已不存在口子（missing）、无人调用与同名遮蔽（unused）均准确拦住', () => {
  const first = reg('基础', 'modules/core/server/wrong.ts', 'registerFoo');
  const dup = reg('基础', 'modules/core/server/actual.ts', 'registerFoo');
  const ghost = reg('基础', 'modules/core/server/ghost.ts', 'registerGhost');
  const dupRes = scanVirtual(
    {
      'modules/core/server/index.ts': "export { registerFoo } from './actual.js';",
      'modules/core/server/actual.ts': 'export function registerFoo() {}',
      'modules/sales/server/use.ts': "import { registerFoo } from '../../core/server/index.js';\nregisterFoo();",
    },
    [first, dup, ghost],
  );
  assert.deepEqual(dupRes.duplicateEntries, [dup]);
  assert.deepEqual(dupRes.wrongFiles, [{ entry: first, actualFile: 'modules/core/server/actual.ts' }]);
  assert.deepEqual(dupRes.missing, [ghost]);
  assert.deepEqual(dupRes.unused, []);
  assert.equal(dupRes.items[0].file, 'modules/core/server/actual.ts');
  assert.deepEqual(dupRes.items[0].callers, ['客户产品订单']);

  const unusedRes = scanVirtual(
    {
      'modules/core/server/index.ts': "export { registerRule } from './rules.js';",
      'modules/core/server/rules.ts': 'export function registerRule() {}',
      'modules/core/shared/index.ts': "export { pageRegistry } from './pages.js';",
      'modules/core/shared/pages.ts': 'export const pageRegistry = { register() {}, recordHref() { return ""; }, params: {} };',
      'modules/sales/server/sample.ts': "import { registerRule } from '../../core/server/index.js';\nexport type Fn = typeof registerRule;\nexport function run(registerRule: () => void) { registerRule(); }",
      'modules/finance/web/sample.ts': "import { pageRegistry } from '../../core/shared/index.js';\nexport const p = pageRegistry.params;\nexport const href = pageRegistry.recordHref();",
    },
    [reg('基础', 'modules/core/server/rules.ts', 'registerRule'), reg('共用-基础', 'modules/core/shared/pages.ts', 'pageRegistry.register')],
  );
  assert.deepEqual(unusedRes.unused.map((u) => u.symbol), ['registerRule', 'pageRegistry.register']);
});

test('回归：直接调、别名导入、命名空间、属性调用、解构调用与模块内部自调均准确识别调用方模块', () => {
  const registries = [
    reg('基础', 'modules/core/server/records/deletion-rules.ts', 'registerReset'),
    reg('共用-基础', 'modules/core/shared/pages.ts', 'pageRegistry.register'),
    reg('删除归档', 'modules/lifecycle/server/records.ts', 'lifecycleRegistry.registerReader'),
    reg('删除归档', 'modules/lifecycle/server/lifecycle.ts', 'lifecycleRegistry.registerArchiveBlocker'),
  ];
  const result = scanVirtual(
    {
      'modules/core/server/index.ts': "export { registerReset } from './records/deletion-rules.js';",
      'modules/core/server/records/deletion-rules.ts': 'export function registerReset() {}',
      'modules/core/server/records/deletion-base.ts': "import { registerReset } from './deletion-rules.js';\nregisterReset();",
      'modules/sales/server/deletion.ts': "import { registerReset } from '../../core/server/index.js';\nimport { lifecycleRegistry } from '../../lifecycle/server/index.js';\nregisterReset();\nconst { registerReader } = lifecycleRegistry;\nregisterReader();",
      'modules/operations/server/deletion.ts': "import { registerReset as addReset } from '../../core/server/index.js';\nimport * as lc from '../../lifecycle/server/index.js';\naddReset();\nlc.lifecycleRegistry.registerReader();",
      'modules/flow/server/deletion.ts': "import { lifecycleRegistry as reg } from '../../lifecycle/server/index.js';\nconst { registerArchiveBlocker: addBlocker } = reg;\naddBlocker();",
      'modules/lifecycle/server/index.ts': "import { registerReader } from './records.js';\nimport { registerArchiveBlocker } from './lifecycle.js';\nexport const lifecycleRegistry = { registerReader, registerArchiveBlocker };",
      'modules/lifecycle/server/records.ts': 'export function registerReader() {}',
      'modules/lifecycle/server/lifecycle.ts': 'export function registerArchiveBlocker() {}',
      'modules/core/shared/index.ts': "export { pageRegistry } from './pages.js';",
      'modules/core/shared/pages.ts': 'function registerPages() {}\nexport const pageRegistry = { register: registerPages, recordHref() {} };',
      'modules/accounts/shared/page-routes.ts': "import { pageRegistry } from '../../core/shared/index.js';\npageRegistry.register();",
      'modules/finance/shared/page-routes.ts': "import { pageRegistry } from '../../core/shared/index.js';\nconst reg = pageRegistry.register;\nreg();",
    },
    registries,
  );
  assert.deepEqual(result.unlisted, []);
  assert.deepEqual(result.missing, []);
  assert.deepEqual(result.unused, []);
  assert.deepEqual(result.items.map((item) => [item.symbol, item.callers]), [
    ['registerReset', ['基础', '客户产品订单', '采购库存']],
    ['pageRegistry.register', ['共用-账号', '共用-财务']],
    ['lifecycleRegistry.registerReader', ['客户产品订单', '采购库存']],
    ['lifecycleRegistry.registerArchiveBlocker', ['单据流转']],
  ]);
});

test('回归：notRegistry 白名单放行业务动作函数，已失效的例外会进 staleNotRegistry', () => {
  const active: NotRegistry = { file: 'modules/flow/server/index.ts', symbol: 'registerArrival', why: '业务服务函数“登记到货”，不是模块间登记口子' };
  const stale: NotRegistry = { file: 'modules/flow/server/index.ts', symbol: 'registerOldAction', why: '已删除的旧函数' };
  const result = scanVirtual(
    {
      'modules/flow/server/index.ts': "export { registerArrival } from './arrival/register-arrival.js';",
      'modules/flow/server/arrival/register-arrival.ts': 'export function registerArrival() {}',
    },
    [],
    [active, stale],
  );
  assert.deepEqual(result.unlisted, []);
  assert.deepEqual(result.staleNotRegistry, [stale]);
});
