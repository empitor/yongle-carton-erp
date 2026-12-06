// 窄引用：财务的模块引用按 refsOf 记录的名字查，写入口按 TypeScript 声明来源和直接调用位置查。
// 财务经财务取数使用业务数据和口径，财务取数只用各业务模块的只读出口（docs/功能/财务取数和补扫.md“财务从哪拿业务数据”）。
// 客户、产品和订单派生字段的写入口只能在登记位置用，防止跳过库存同步、厂区核对和订单进度计算。
// 单据流转用采购库存的服务端只经库存窗口一个文件，别的文件从窗口按用途取，单据流转对采购库存用了什么一眼看得出。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { memberViolations, type MemberGuard } from './module-member-guards.js';
import { canUse, moduleOf, ownerModule } from './module-map.js';
import { all, refsOf, tools, type Ref } from './module-refs.js';

const narrowRefs: { from: string; to: string; allowed: () => string[]; how: string }[] = [
  ...[
    ['客户产品订单', 'salesForFinanceFacts'],
    ['采购库存', 'operationsForFinanceFacts'],
    ['单据流转', 'flowForFinanceFacts'],
  ].map(([to, name]) => ({
    from: '财务取数', to, allowed: () => [name],
    how: '财务取数只用业务模块的只读出口 ' + name,
  })),
  {
    from: '财务',
    to: '财务取数',
    allowed: () => ['financeFacts'],
    how: '财务业务数据只经 financeFacts 取得',
  },
  ...['共用-删除归档', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-业务总览'].map((to) => ({
    from: '财务', to, allowed: () => [],
    how: '财务经 financeFacts 使用来源校验、金额计算和业务显示',
  })),
];

/** 表里管着的模块的文件（只解析这些，别的模块不受这张表管） */
const ruledFiles = () => all.filter((f) => narrowRefs.some((n) => n.from === moduleOf(f)?.name));

/** 模块代码一个文件的窄引用违规 */
function narrowViolations(f: string, refs: Ref[] = refsOf(f)) {
  const from = moduleOf(f);
  const out: string[] = [];
  for (const r of refs) {
    const to = r.target ? moduleOf(r.target) : undefined;
    const rule = narrowRefs.find((n) => n.from === from?.name && n.to === to?.name);
    if (!rule) continue;
    const allowed = new Set(rule.allowed());
    const bad = r.names ? r.names.filter((n) => !allowed.has(n)) : ['（看不出引了哪些名字，改成 import { 名字 } from 的写法）'];
    for (const n of bad) out.push(f + ':' + r.line + '（' + rule.from + '）→ ' + r.target + ' 的 ' + n + '：' + rule.how);
  }
  return out;
}

const records = 'modules/sales/server/records.ts';
const products = 'modules/sales/server/products.ts';
const sites = 'modules/sales/server/customer-sites.ts';
const saves = 'modules/sales/server/save-record.ts';
const salesEntry = 'modules/sales/server/index.ts';
const progress = 'modules/flow/server/rules/order-progress.ts';
const operationsRegistryFile = 'modules/operations/server/registry.ts';
const operationsEntry = 'modules/operations/server/index.ts';
const operationsHooks = 'modules/flow/server/operations-hooks.ts';
const batchExportHooks = 'modules/documents/server/deletion.ts';
const stockWindow = 'modules/flow/server/documents/stock-window.ts';
const completeBatchExport = 'modules/operations/server/batches/complete-export.ts';
const operationsService = 'modules/operations/server/service.ts';

const memberGuards: readonly MemberGuard[] = [
  {
    name: 'registerFlow',
    definedIn: operationsRegistryFile,
    callers: [{ file: operationsEntry, functions: ['operationsForFlow.registerFlow'] }],
    how: '只经插座成员 operationsForFlow.registerFlow（modules/operations/server/index.ts）登记，不另开转出口',
  },
  {
    name: 'operationsForFlow',
    member: 'registerFlow',
    definedIn: operationsEntry,
    callers: [{ file: operationsHooks }],
    how: '只有 modules/flow/server/operations-hooks.ts 直接登记采购库存的单据钩子',
  },
  {
    name: 'registerBatchExports',
    definedIn: operationsRegistryFile,
    callers: [{ file: operationsEntry, functions: ['operationsForDocuments.registerBatchExports'] }],
    how: '只经插座成员 operationsForDocuments.registerBatchExports（modules/operations/server/index.ts）登记，不另开转出口',
  },
  {
    name: 'operationsForDocuments',
    member: 'registerBatchExports',
    definedIn: operationsEntry,
    callers: [{ file: batchExportHooks }],
    how: '只有 modules/documents/server/deletion.ts 登记订货批次的来源导出钩子',
  },
  {
    name: 'completeExport',
    definedIn: completeBatchExport,
    callers: [{ file: operationsService, functions: ['OrderBatchService.completeExport'] }],
    how: '订货单交付后的状态和批次更新，只经 OrderBatchService.completeExport',
  },
  {
    name: 'updateProduct',
    definedIn: records,
    callers: [{ file: saves, functions: ['saveUpdatedProduct'] }],
    how: '经 saveUpdatedProduct 改产品，在同一保存点同步成品库存',
  },
  {
    name: 'updateProduct',
    definedIn: products,
    callers: [{ file: products, functions: ['saveProductRecord'] }],
    how: '经 saveUpdatedProduct 改产品，在同一保存点同步成品库存',
  },
  {
    name: 'saveProductRecord',
    definedIn: products,
    callers: [{ file: records, functions: ['createProduct', 'updateProduct'] }],
    how: '从 createProduct 新建产品，或经 saveUpdatedProduct 改产品并同步成品库存',
  },
  {
    name: 'updateCustomer',
    definedIn: records,
    callers: [{ file: saves, functions: ['saveUpdatedCustomer'] }],
    how: '经 saveUpdatedCustomer 改客户，先核对待送货单还挂着的厂区',
  },
  {
    name: 'replaceCustomerSites',
    definedIn: sites,
    callers: [{ file: records, functions: ['createCustomer', 'updateCustomer'] }],
    how: '只在 createCustomer、updateCustomer 中换厂区，更新客户先经 saveUpdatedCustomer 核对待送货单',
  },
  ...['setDerivedOrderStatus', 'recomputeOrderTotals'].flatMap((name) => [
    {
      name,
      definedIn: records,
      callers: [{ file: salesEntry, functions: ['salesForFlow.' + name] }],
      how: '只经插座成员 salesForFlow.' + name + '（modules/sales/server/index.ts）调用，不另开转出口',
    },
    {
      name: 'salesForFlow',
      member: name,
      definedIn: salesEntry,
      callers: [{ file: progress }],
      how: '订单状态写回和合计重算由 modules/flow/server/rules/order-progress.ts 按有效单据调用',
    },
  ]),
];

test('窄引用：财务经只读窗口用业务数据和口径', () => {
  assert.deepEqual(ruledFiles().flatMap((f) => narrowViolations(f)), []);
});

test('窄引用：生产代码在登记位置使用受限写入口和采购库存登记口子', () => {
  assert.deepEqual(memberViolations([...all, ...tools], (file) => readFileSync(file, 'utf8'), memberGuards), []);
});

/**
 * 单据流转服务端一个文件引采购库存服务端出口的违规：只有库存窗口引插座 operationsForFlow；
 * 启动时登记单据事实和连带的 operations-hooks.ts 也引它，但只点 registerFlow（守卫见上面 memberGuards）
 */
function stockWindowViolations(f: string, text = readFileSync(f, 'utf8')) {
  if (!f.startsWith('modules/flow/server/')) return [];
  const how = '：单据流转只经库存窗口 ' + stockWindow + ' 用采购库存的服务端（插座 operationsForFlow），别的文件从窗口按用途取';
  const allowed = f === stockWindow || f === operationsHooks ? ['operationsForFlow'] : [];
  const out = refsOf(f, text).filter((r) => r.target?.startsWith('modules/operations/server/')).flatMap((r) =>
    (r.names ? r.names.filter((n) => !allowed.includes(n)) : ['（看不出引了哪些名字）']).map((n) => f + ':' + r.line + ' 的 ' + n + how));
  if (f === operationsHooks && /\boperationsForFlow\b(?!\.registerFlow\()/.test(text.replace(/^import [^;]*;/gm, '')))
    out.push(f + ' 只点 operationsForFlow.registerFlow' + how);
  return out;
}

test('窄引用：单据流转只经库存窗口用采购库存的服务端', () => {
  assert.deepEqual(all.flatMap((f) => stockWindowViolations(f)), []);
});

test('回归：单据流转别的文件引采购库存服务端出口、登记文件点别的成员都报，经窗口取、引共用层不报', () => {
  const socket = "import { operationsForFlow } from '../../../operations/server/index.js';\n";
  const other = 'modules/flow/server/rules/sample.ts';
  for (const text of [socket, socket.replace('import {', 'import type {'), "import { OperationsService } from '../../../operations/server/index.js';",
    "const load = () => import('../../../operations/server/index.js');"])
    assert.equal(stockWindowViolations(other, text).length, 1, text);
  assert.match(stockWindowViolations(stockWindow, "import { OperationsService } from '../../../operations/server/index.js';").join(), /的 OperationsService/);
  const hooks = "import { operationsForFlow } from '../../operations/server/index.js';\n";
  assert.deepEqual(stockWindowViolations(operationsHooks, hooks + 'operationsForFlow.registerFlow({});'), []);
  assert.equal(stockWindowViolations(operationsHooks, hooks + 'operationsForFlow.registerFlow({}); operationsForFlow.stock(store);').length, 1);
  assert.deepEqual(stockWindowViolations(stockWindow, socket + 'export const reads = operationsForFlow.stock;'), []);
  assert.deepEqual(stockWindowViolations(other, "import { stockReads } from '../documents/stock-window.js';\n" +
    "import { operationsSharedForFlow } from '../../../operations/shared/index.js';"), []);
  assert.deepEqual(stockWindowViolations('modules/overview/server/sample.ts', socket), [], '别的模块不受这条管');
});

test('回归：财务走财务取数，取数走业务只读出口', () => {
  const blocked: [text: string, expect: string][] = [
    ["import * as facts from '../../finance-facts/server/index.js';", '看不出引了哪些名字'],
    ["export const load = () => import('../../finance-facts/server/index.js');", '看不出引了哪些名字'],
    ["import { flowInput } from '../../flow/shared/index.js';", '的 flowInput'],
    ["import { flowDocumentSchema } from '../../flow/shared/index.js';", '的 flowDocumentSchema'],
    ["import { financeSourceSchemas } from '../../flow/shared/index.js';", '的 financeSourceSchemas'],
    ["import { arrivalLineValue } from '../../flow/shared/index.js';", '的 arrivalLineValue'],
    ["import { priceText } from '../../operations/shared/index.js';", '的 priceText'],
    ["import { movementSource } from '../../operations/shared/index.js';", '的 movementSource'],
  ];
  for (const [text, expect] of blocked) {
    const found = narrowViolations('modules/finance/server/sample.ts', refsOf('modules/finance/server/sample.ts', text));
    assert.ok(found.some((x) => x.includes(expect)), '应拦住：' + text + '\n实际：' + JSON.stringify(found));
  }
  const file = 'modules/finance/server/sample.ts';
  assert.deepEqual(narrowViolations(file, refsOf(file, "import { financeFacts } from '../../finance-facts/server/index.js';")), []);
  const facts = 'modules/finance-facts/server/sample.ts';
  for (const [dir, allowed, denied] of [
    ['flow', 'flowForFinanceFacts', 'FlowService'],
    ['operations', 'operationsForFinanceFacts', 'OperationsService'],
    ['sales', 'salesForFinanceFacts', 'sales'],
  ]) {
    const refs = (name: string) => refsOf(facts, "import { " + name + " } from '../../" + dir + "/server/index.js';");
    assert.deepEqual(narrowViolations(facts, refs(allowed)), []);
    assert.match(narrowViolations(facts, refs(denied)).join('\n'), new RegExp('的 ' + denied));
    assert.equal(canUse(ownerModule('modules/finance/server/index.ts'), ownerModule('modules/' + dir + '/server/index.ts')), false);
  }
  // 别的模块不受这张表管
  assert.deepEqual(narrowViolations('modules/overview/server/sample.ts', refsOf('modules/overview/server/sample.ts', "import { FlowService } from '../../flow/server/index.js';")), []);
});

// 用虚构模块重建真实出口关系，TypeChecker 必须从每个片段实际解析符号。
const fixtures = new Map([
  [completeBatchExport, 'export function completeExport() {}'],
  [operationsRegistryFile, 'export function registerFlow() {} export function registerBatchExports() {}'],
  [operationsEntry, "import { registerBatchExports, registerFlow } from './registry.js';\n" +
    'export const operationsForFlow = { stock() {}, registerFlow: () => registerFlow() };\n' +
    'export const operationsForDocuments = { batches() {}, registerBatchExports: () => registerBatchExports() };'],
  [records, 'export function updateProduct() {} export function updateCustomer() {} ' +
    'export function setDerivedOrderStatus() {} export function recomputeOrderTotals() {} export function sales() {}'],
  [products, 'function updateProduct() {} export function saveProductRecord() { updateProduct(); }'],
  [sites, 'export function replaceCustomerSites() {}'],
  [salesEntry, "import { setDerivedOrderStatus, recomputeOrderTotals } from './records.js';\nexport { sales } from './records.js';\n" +
    'export const salesForFlow = { products() {}, setDerivedOrderStatus: () => setDerivedOrderStatus(), ' +
    'recomputeOrderTotals: () => recomputeOrderTotals() };'],
]);

function inspect(changes: Record<string, string>) {
  const sources = new Map([...fixtures, ...Object.entries(changes)]);
  return memberViolations([...sources.keys()], (file) => sources.get(file) ?? '', memberGuards);
}

test('订货单导出底层写入只由订货单服务的交付完成方法直接调用', () => {
  const ref = "import { completeExport } from './batches/complete-export.js';";
  const allowed = ref + 'class OrderBatchService { completeExport() { completeExport(); } }';
  assert.deepEqual(inspect({ [operationsService]: allowed }), []);
  assertBlocked(operationsService, allowed.replace('class OrderBatchService', 'class OtherService'), 'completeExport');
  assertBlocked(operationsService, allowed.replace('completeExport() {', 'preview() {'), 'completeExport');
});

function assertBlocked(file: string, text: string, name: string) {
  assert.ok(inspect({ [file]: text }).some((error) => error.startsWith(file + ':') && error.includes(' 的 ' + name + '：')), text);
}

test('回归：产品底层写入只能经各自登记的函数，识别真实别名和 Unicode 转义', () => {
  const imported = "import { updateProduct as write } from './records.js';\n";
  assertBlocked(saves, imported + 'function other() { write(); }', 'updateProduct');
  assertBlocked(saves, imported + 'function saveUpdatedProduct() { return () => write(); }', 'updateProduct');
  assertBlocked(saves, String.raw`import { update\u0050roduct as write } from './records.js'; write();`, 'updateProduct');
  assertBlocked('modules/sales/server/other.ts', "import { saveProductRecord as save } from './products.js'; save();", 'saveProductRecord');
  assertBlocked(records, (fixtures.get(records) ?? '') +
    "import { saveProductRecord as save } from './products.js'; function other() { save(); }", 'saveProductRecord');
  assertBlocked(products, (fixtures.get(products) ?? '') + 'function other() { updateProduct(); }', 'updateProduct');
  assert.deepEqual(inspect({
    [saves]: imported + 'function saveUpdatedProduct() { inSavepoint(db, () => (write)()); }',
    [records]: (fixtures.get(records) ?? '').replace('function updateProduct() {}', 'function updateProduct() { save(); }') +
      "import { saveProductRecord as save } from './products.js'; function createProduct() { save(); }",
  }), []);
});

test('回归：厂区写入只在新建或更新客户时执行，更新只经 saveUpdatedCustomer 调用', () => {
  const customer = "import { updateCustomer as write } from './records.js';\n";
  const site = "import { replaceCustomerSites as replace } from './customer-sites.js';\n";
  assertBlocked(saves, customer + 'function saveUpdatedProduct() { write(); }', 'updateCustomer');
  assertBlocked(saves, site + 'function saveUpdatedCustomer() { replace(); }', 'replaceCustomerSites');
  assertBlocked(records, site + (fixtures.get(records) ?? '') + 'function other() { replace(); }', 'replaceCustomerSites');
  assert.deepEqual(inspect({
    [saves]: customer + 'function saveUpdatedCustomer() { inSavepoint(db, () => write()); }',
    [records]: site + (fixtures.get(records) ?? '').replace('function updateCustomer() {}', 'function updateCustomer() { replace(); }') +
      'function createCustomer() { replace(); }',
  }), []);
});

test('回归：受限写入口不能改名或整包转出口', () => {
  assertBlocked(salesEntry, "export { setDerivedOrderStatus as write } from './records.js';", 'setDerivedOrderStatus');
  assertBlocked(salesEntry, "export * from './records.js';", 'recomputeOrderTotals');
  assertBlocked(salesEntry, "export * as raw from './records.js';", 'updateProduct');
  assertBlocked(salesEntry, "export import raw = require('./records.js');", 'updateProduct');
  assertBlocked(saves, "import { updateProduct as write } from './records.js'; export { write as byName };", 'updateProduct');
  assertBlocked('modules/sales/server/other.ts', "export { saveProductRecord as save } from './products.js';", 'saveProductRecord');
  assertBlocked('modules/flow/server/other.ts', "export * from '../../sales/server/index.js';", 'salesForFlow.setDerivedOrderStatus');
});

test('回归：不允许用下标、解构或转存逃出调用位置，也不允许间接调用', () => {
  const imported = "import * as raw from './records.js';\n";
  const blocked = [
    "const key = 'update' + 'Product'; raw[key]();",
    String.raw`raw['update\u0050roduct']();`,
    "const { ['update' + 'Product']: write } = raw; write();",
    'const { updateProduct: write } = raw; write();',
    'const copy = raw; copy.updateProduct();',
    'raw[externalKey]();',
  ];
  for (const use of blocked) assertBlocked(saves, imported + 'function other() { ' + use + ' }', 'updateProduct');
  for (const use of ['.call(null)', '.apply(null, [])', '.bind(null)()'])
    assertBlocked(saves, imported + 'function saveUpdatedProduct() { raw.updateProduct' + use + '; }', 'updateProduct');
  assertBlocked(saves, imported + 'function saveUpdatedProduct() { return raw.updateProduct; }', 'updateProduct');
  assertBlocked(saves, "async function other() { (await import('./rec' + 'ords.js')).updateProduct(); }", 'updateProduct');
  assert.deepEqual(inspect({
    [saves]: imported + "const key = 'update' + 'Product'; function saveUpdatedProduct() { raw[key](); }",
  }), []);
});

test('回归：先按文字筛文件不漏：路径写转义、动态加载转出口的文件照查，只在注释里提到路径的不算引用', () => {
  // 反斜杠用普通字符串写：tsx 转译时会解开 String.raw 里的转义
  assertBlocked(saves, "import { updateProduct as write } from '.\\u002frecords.js'; write();", 'updateProduct');
  assertBlocked(saves, "import { updateProduct as write } from '\\x2e/records.js'; write();", 'updateProduct');
  // 续行（反斜杠接换行）写在开头、写在中间，和 \. 这种不变的转义
  assertBlocked(saves, "import { updateProduct as write } from '\\\n./records.js'; write();", 'updateProduct');
  assertBlocked(saves, "import { updateProduct as write } from './rec\\\nords.js'; write();", 'updateProduct');
  assertBlocked(saves, "import { updateProduct as write } from './rec\\\r\nords.js'; write();", 'updateProduct');
  assertBlocked(saves, "import { updateProduct as write } from '\\./records.js'; write();", 'updateProduct');
  // 只认一种写法（关键字后紧跟引号、引号里没有反斜杠）：夹注释、换行后再转义、转出、require 的照样解出真路径
  assertBlocked(saves, "import { updateProduct as write } from /* 虚构 */ '\\x2e/records.js'; write();", 'updateProduct');
  assertBlocked(saves, "import { updateProduct as write } from\n  '\\u{2e}/records.js'; write();", 'updateProduct');
  assertBlocked(saves, "export { updateProduct } from '\\x2e/records.js';", 'updateProduct');
  assertBlocked(saves, "import r = require('\\x2e/records.js'); r.updateProduct();", 'updateProduct');
  const relay = 'modules/sales/server/relay.ts';
  const loader = 'modules/sales/server/loader.ts';
  const found = inspect({
    [relay]: "export * from './records.js';",
    [loader]: "async function other() { (await import('./relay.js')).updateProduct(); }",
  });
  assert.ok(found.some((e) => e.startsWith(relay + ':')), found.join('\n'));
  assert.ok(found.some((e) => e.startsWith(loader + ':') && e.includes(' 的 updateProduct：')), found.join('\n'));
  assert.deepEqual(inspect({ [loader]: "// './records.js'\nconst load = () => import('./elsewhere.js');" }), []);
});

test('回归：粗筛按每种引号各切一遍，注释、字符串、正则里的引号骗不过；preProcessFile 不认的写法照样认', () => {
  const x = 'modules/sales/server/x.ts';
  const use = "import { updateProduct as w } from './records.js'; w();";
  const samples = [
    // 注释、字符串、模板、正则里先写一个引号接点，把后面真路径的引号错开
    "/* '. */ " + use,
    "/* from '. */ " + use,
    'const s = "\'."; ' + use,
    'const t = `\'.`; ' + use,
    "const r = /'./; " + use,
    "/* '. */ export { updateProduct } from './records.js';",
    "/* '. */ const { updateProduct } = require('./records.js'); updateProduct();",
    "const s = \"'.\"; async function f() { (await import('./records.js')).updateProduct(); }",
    // 双引号路径里夹单引号，再写转义
    'import { updateProduct as w } from "./x\'/../records.js"; w();',
    'import { updateProduct as w } from "./x\'/../rec\\x6frds.js"; w();',
    // 行分隔符续行
    "import { updateProduct as w } from '\\\u2028./records.js'; w();",
    // 正则字面量里的引号（preProcessFile 会读错，旧判定也漏）
    'const r = /`/;\n' + use + '\nconst t = `x`;',
    "const r = /'/; " + use,
    // export * as（preProcessFile 不认，旧判定也漏）
    "export * as r from './records.js';",
    // require 写成转义的名字，路径算出来
    "\\u0072equire('./rec' + 'ords.js').updateProduct();",
  ];
  for (const text of samples) assert.ok(inspect({ [x]: text }).some((e) => e.startsWith(x + ':') && e.includes(' 的 updateProduct：')), text);
});

// 插座值上按成员登记守卫：别的成员哪里都能用，登记的成员只许登记的文件直接调；引用不拦，每一处用法都查。
const salesSocket = "import { salesForFlow } from '../../../sales/server/index.js';\n";

test('回归：订单状态和合计经插座 salesForFlow，只允许订单进度直接调用', () => {
  const other = 'modules/flow/server/rules/other.ts';
  for (const member of ['setDerivedOrderStatus', 'recomputeOrderTotals']) {
    const guard = 'salesForFlow.' + member;
    assert.deepEqual(inspect({ [progress]: salesSocket + 'function refresh() { salesForFlow.' + member + '(); }' }), []);
    assert.deepEqual(inspect({ [progress]: salesSocket + 'function refresh() { (salesForFlow).' + member + '?.(); }' }), []);
    // 别的文件直接调
    assertBlocked(other, salesSocket + 'function refresh() { salesForFlow.' + member + '(); }', guard);
    assertBlocked(other, salesSocket + "salesForFlow['" + member + "']();", guard);
    assertBlocked(other, "import * as sales from '../../../sales/server/index.js';\nsales.salesForFlow." + member + '();', guard);
    assertBlocked(other, "async function refresh() { (await import('../../../sales/server/index.js')).salesForFlow." + member + '(); }', guard);
    // 先存再调、解构、间接调：在订单进度里也不行
    assertBlocked(progress, salesSocket + 'const copy = salesForFlow; copy.' + member + '();', guard);
    assertBlocked(progress, salesSocket + 'const write = salesForFlow.' + member + '; write();', guard);
    assertBlocked(progress, salesSocket + 'const { ' + member + ': write } = salesForFlow; write();', guard);
    assertBlocked(progress, salesSocket + 'salesForFlow.' + member + '.call(null);', guard);
    assertBlocked(progress, salesSocket + 'salesForFlow[key]();', guard);
    // 整个插座值交出去、换个出口转出
    assertBlocked(other, salesSocket + 'refresh(salesForFlow);', guard);
    assertBlocked(other, "export { salesForFlow } from '../../../sales/server/index.js';", guard);
    // 底层函数只由插座调：不另开转出口，客户产品订单里别的文件也不直接调
    assertBlocked(salesEntry, (fixtures.get(salesEntry) ?? '') + "\nexport { " + member + " } from './records.js';", member);
    assertBlocked('modules/sales/server/other.ts', "import { " + member + " } from './records.js';\n" + member + '();', member);
  }
  // 一个插座值上的两条守卫各报各的
  const both = inspect({ [other]: salesSocket + 'const copy = salesForFlow; copy.records();' }).join('\n');
  assert.match(both, /的 salesForFlow\.setDerivedOrderStatus：/);
  assert.match(both, /的 salesForFlow\.recomputeOrderTotals：/);
  // 插座别的成员哪里都能用；只取类型不算用
  assert.deepEqual(inspect({
    'modules/flow/server/assistant/cards.ts': salesSocket + 'salesForFlow.records();',
    [other]: salesSocket + 'type Write = typeof salesForFlow.setDerivedOrderStatus;',
  }), []);
  assert.ok(![...all, ...tools].some((file) => file.startsWith('tests/')), '只扫生产代码和脚本');
});

test('回归：底层写函数钉在插座成员上，出口文件里另包一个值、另写函数去调都报', () => {
  const sales = fixtures.get(salesEntry) ?? '';
  for (const member of ['setDerivedOrderStatus', 'recomputeOrderTotals']) {
    assertBlocked(salesEntry, sales + '\nexport const salesForAdmin = { write: () => ' + member + '() };', member);
    assertBlocked(salesEntry, sales + '\nexport const salesForAdmin = { write() { ' + member + '(); } };', member);
    assertBlocked(salesEntry, sales + '\nexport const salesForAdmin = { nested: { write: () => ' + member + '() } };', member);
    assertBlocked(salesEntry, sales + '\nexport function write() { ' + member + '(); }', member);
    // 同名的局部对象不算插座
    assertBlocked(salesEntry, sales + '\nfunction local() { const salesForFlow = { ' + member + ': () => ' + member + '() }; }', member);
  }
  // 插座里别的成员去调也报
  const swapped = sales.replace('recomputeOrderTotals: () => recomputeOrderTotals()', 'recomputeOrderTotals: () => setDerivedOrderStatus()');
  assertBlocked(salesEntry, swapped, 'setDerivedOrderStatus');
  const ops = fixtures.get(operationsEntry) ?? '';
  assertBlocked(operationsEntry, ops + '\nexport const operationsForAdmin = { register: () => registerBatchExports() };', 'registerBatchExports');
  // 照登记的成员写，方法写法也认
  const method = sales.replace('setDerivedOrderStatus: () => setDerivedOrderStatus()', 'setDerivedOrderStatus() { setDerivedOrderStatus(); }');
  assert.deepEqual(inspect({ [salesEntry]: method }), []);
});

test('回归：动态引入接 .then() 也按名字查，看不出取了什么的接法全报', () => {
  const load = "import('../../../sales/server/index.js')";
  const other = 'modules/flow/server/rules/other.ts';
  const guard = 'salesForFlow.setDerivedOrderStatus';
  assert.deepEqual(inspect({ [progress]: load + '.then((m) => m.salesForFlow.setDerivedOrderStatus());' }), []);
  assert.deepEqual(inspect({ [other]: load + '.then((m) => m.salesForFlow.records());' }), []);
  assertBlocked(other, load + '.then((m) => m.salesForFlow.setDerivedOrderStatus());', guard);
  assertBlocked(other, load + '.then(function (m) { return m.salesForFlow.recomputeOrderTotals(); });', 'salesForFlow.recomputeOrderTotals');
  assertBlocked(other, load + '.then(({ salesForFlow: s }) => s.setDerivedOrderStatus());', guard);
  assertBlocked(other, load + '.then((m) => keep(m));', guard);
  assertBlocked(other, load + '.then((m) => ({ m }));', guard);
  assertBlocked(other, load + '.then(keep);', guard);
  assertBlocked(other, load + '.catch(() => null).then((m) => m?.salesForFlow.setDerivedOrderStatus());', guard);
  assertBlocked(other, 'async function f() { await ' + load + '.then((m) => m.salesForFlow.setDerivedOrderStatus()); }', guard);
  assertBlocked('modules/sales/server/other.ts', "import('./records.js').then((m) => m.setDerivedOrderStatus());", 'setDerivedOrderStatus');
});

test('回归：同名参数、局部变量、对象属性和普通字符串不算受限入口', () => {
  assert.deepEqual(inspect({
    [saves]: "import { updateProduct as write } from './records.js';\n" +
      'function saveUpdatedProduct() { write(); }\n' +
      'function other(write: () => void) { write(); }\n' +
      'function show(updateProduct: string) { return { updateProduct }; }\n' +
      "const unrelated = { replaceCustomerSites() {} }; unrelated['replaceCustomerSites']();\n" +
      "const { saveProductRecord: local } = { saveProductRecord: () => 'saveProductRecord' }; local();",
    ['modules/sales/server/other.ts']: "export const updateCustomer = 'updateCustomer';",
    ['scripts/sample.mjs']: "const { sales } = await import('../server/sales/index.js'); sales();",
  }), []);
});

test('回归：采购库存的单据钩子经插座 operationsForFlow，只允许在单据流转装配文件直接登记', () => {
  const guard = 'operationsForFlow.registerFlow';
  const other = 'modules/flow/server/other.ts';
  const named = "import { operationsForFlow as socket } from '../../operations/server/index.js';\n";
  const namespace = "import * as ops from '../../operations/server/index.js';\n";
  assert.deepEqual(inspect({ [operationsHooks]: named + 'socket.registerFlow();' }), []);
  assert.deepEqual(inspect({ [operationsHooks]: namespace + "ops.operationsForFlow['registerFlow']();" }), []);
  assert.deepEqual(inspect({ [other]: 'const registry = { registerFlow() {} }; registry.registerFlow();' }), []);
  const fromWindow = named.replace('../../operations', '../../../operations');
  assert.deepEqual(inspect({ [stockWindow]: fromWindow + 'export const { stock } = socket; socket.stock();' }), []);
  assert.deepEqual(inspect({
    [other]: "import type { operationsForFlow as socket } from '../../operations/server/index.js';" +
      'type Hook = typeof socket.registerFlow;',
  }), []);
  assertBlocked(other, named + 'socket.registerFlow();', guard);
  assertBlocked(other, namespace + "ops.operationsForFlow['register' + 'Flow']();", guard);
  assertBlocked(other, "(await import('../../operations/server/index.js')).operationsForFlow.registerFlow();", guard);
  assertBlocked(other, "export { operationsForFlow } from '../../operations/server/index.js';", guard);
  assertBlocked(stockWindow, fromWindow + 'export const { registerFlow } = socket;', guard);
  assertBlocked(operationsHooks, named + 'const { registerFlow: register } = socket; register();', guard);
  assertBlocked(operationsHooks, named + 'const copy = socket; copy.registerFlow();', guard);
  assertBlocked(operationsHooks, named + 'socket.registerFlow.call(socket);', guard);
  // 底层函数只由插座调，不另开转出口
  assertBlocked(operationsEntry, (fixtures.get(operationsEntry) ?? '') + "\nexport { registerFlow } from './registry.js';", 'registerFlow');
  assertBlocked('modules/operations/server/other.ts', "import { registerFlow } from './registry.js';\nregisterFlow();", 'registerFlow');
});

test('回归：订货批次的来源钩子经插座 operationsForDocuments，只由单据导出直接登记', () => {
  const guard = 'operationsForDocuments.registerBatchExports';
  const socket = "import { operationsForDocuments } from '../../operations/server/index.js';\n";
  const other = 'modules/documents/server/other.ts';
  assert.deepEqual(inspect({
    [batchExportHooks]: socket + 'operationsForDocuments.registerBatchExports();',
    [other]: socket + 'operationsForDocuments.batches();',
  }), []);
  assertBlocked(other, socket + 'operationsForDocuments.registerBatchExports();', guard);
  assertBlocked(operationsHooks, socket + 'operationsForDocuments.registerBatchExports();', guard);
  assertBlocked(batchExportHooks, socket + 'const copy = operationsForDocuments; copy.registerBatchExports();', guard);
  assertBlocked(batchExportHooks, socket + 'const register = operationsForDocuments.registerBatchExports; register();', guard);
  assertBlocked(batchExportHooks, socket + 'operationsForDocuments.registerBatchExports.bind(null)();', guard);
  // 底层函数只由插座调，不另开转出口
  assertBlocked(operationsEntry, (fixtures.get(operationsEntry) ?? '') + "\nexport { registerBatchExports } from './registry.js';", 'registerBatchExports');
  assertBlocked('modules/operations/server/other.ts', "import { registerBatchExports } from './registry.js';\nregisterBatchExports();", 'registerBatchExports');
});
