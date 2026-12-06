// 模块之间只经插座沟通（判定在 module-sockets*.ts，规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”）。
// - 拦什么：1. 业务模块和装配从别的模块 server/、schema/、web/ 出口取的名字不是插座（基线 sockets，只许变少）；
//   2. 插座文件里有类型以外的东西、引了本模块实现或包、文件名不对；3. 插座值没有验收测试、tests/sockets/ 下对不上插座文件；
//   4. 验收测试引了本模块内部文件；5. 插座类型的成员验收测试没从插座值点到；6. 出口转出了插座值标注的插座类型；
//   7. 插座类型名、插座文件名和值名对不上；8. 一个插座文件里有两个插座；9. 分了层的模块里插座文件不在最下一层；
//   10. 插座文件从别家 server/、schema/、web/ 出口取的类型不是那家的插座（露出别家的服务类、实现类型）；
//   11. 同一个模块不同层（server、schema、web、共用层）的插座值同名，名字里标层的词和层对不上（服务端带 Server，
//   前端不标 Web，共用层不标 Shared）（2–11 没有基线，一条都不许有）。
// - 为什么：删掉一个模块重写只动它自己的目录，靠的是别的模块只认插座、插座有一套插上去必须过的验收测试。
// - 被拦了先想什么办法：1. 用的东西包进提供方 sockets/ 的插座类型，实现用类型标注对上，用的一方只取插座值；
//   2. 实现搬回模块，插座文件只留类型；3. 照插座文件名补验收测试；4. 改经模块出口拿插座值；5. 补测那个成员；
//   6. 出口删掉那个类型，用的一方写 typeof 值名；7. 照值名改类型名、文件名；8. 拆成一个插座一个文件；
//   9. 在模块表把 sockets/ 登记进最下一层；10. 换成那家的插座类型、插座值（typeof 值名）或它 shared/ 里的形状，
//   那家还没有就先让它加插座；11. 服务端的用原名，前端的改叫 <提供方>WebFor<使用方>，
//   共用层的改叫 <提供方>SharedFor<使用方>。
// - 例外登记在哪：没有例外清单；第 1 条现在就有的记在 module-baseline/sockets.json，只许变小。
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { test } from 'node:test';
import { baselineProblems, compareEntries, followupBaseline } from './module-baseline.js';
import { resolve } from './module-refs.js';
import { projectSocketInput, socketRuleViolations, socketUseViolations, type SocketInput } from './module-sockets.js';

const HOW = '改法见 docs/架构/插座.md“插座：模块之间只经插座沟通”。';

/** 虚构的小项目：样例里给了的文件按样例认，别的照真实项目解析（真有的出口路径） */
function project(texts: Record<string, string>): SocketInput {
  return {
    files: Object.keys(texts),
    read: (f) => {
      assert.ok(f in texts, '样例里没给这个文件的内容：' + f);
      return texts[f];
    },
    resolve: (from, spec) => {
      const raw = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, '');
      return [raw, raw + '.ts', raw + '.tsx', raw + '/index.ts'].find((c) => c in texts) ?? resolve(from, spec);
    },
  };
}
const whats = (list: { what: string }[]) => list.map((v) => v.what.replace(/（docs\/.*）$/, ''));

const SALES = 'modules/sales/server/index.ts';
const SALES_SOCKET = 'modules/sales/server/sockets/sales-for-flow.ts';
/** 客户产品订单的出口和实现：插座值、插座类型，和几种不算插座的 */
const salesSide = {
  [SALES_SOCKET]: 'export type SalesForFlow = { orders: { read: () => number } };\nexport type Shape = { id: number };',
  'modules/flow/server/sockets/flow-reads.ts': 'export type FlowReads = { list: () => number[] };',
  'modules/sales/server/facade.ts': [
    "import type { SalesForFlow } from './sockets/sales-for-flow.js';",
    "import type { FlowReads } from '../../flow/server/sockets/flow-reads.js';",
    'export const salesForFlow: SalesForFlow = build();',
    'export const loose = build();',
    'export function helper() {}',
    'export class Service {}',
    'export let later: SalesForFlow = salesForFlow;',
    'export type Local = { id: number };',
    'export const typed: Local = { id: 1 };',
    'export const borrowed: FlowReads = build();',
  ].join('\n'),
  [SALES]: [
    "export { salesForFlow, loose, helper, Service, later, typed, borrowed, type Local } from './facade.js';",
    "export type { SalesForFlow, Shape } from './sockets/sales-for-flow.js';",
    "import { salesForFlow as inner } from './facade.js';",
    'export const renamed = inner;',
    'export { inner as alias };',
    'export default inner;',
  ].join('\n'),
};

test('第 1 条：插座值、插座类型放过（顺着 export … from、别名、export default 找到声明）', () => {
  const user = [
    "import first, { salesForFlow, alias, type SalesForFlow, type Shape } from '../../sales/server/index.js';",
    'first.orders.read(); salesForFlow.orders.read(); alias.orders.read();',
  ].join('\n');
  assert.deepEqual(socketUseViolations(project({ ...salesSide, 'modules/flow/server/sample.ts': user })), []);
});

test('第 1 条：函数、类、没标注的常量、let、标注了非插座类型或别家插座类型的，一个名字一条', () => {
  const user = [
    "import { loose, helper, Service, later, typed, borrowed, renamed, type Local } from '../../sales/server/index.js';",
    "export const again = () => import('../../sales/server/index.js').then((m) => m.helper);",
  ].join('\n');
  const found = socketUseViolations(project({ ...salesSide, 'modules/flow/server/sample.ts': user }));
  assert.deepEqual(
    found.map((v) => [v.module, v.line, v.what]),
    ['borrowed', 'helper', 'later', 'Local', 'loose', 'renamed', 'Service', 'typed'].map((name) => ['单据流转', 1, '用了 客户产品订单 的 ' + name + '，不是插座']),
  );
  assert.ok(found.every((v) => v.file === 'modules/flow/server/sample.ts'));
});

test('第 1 条：按需加载的页面入口、看不出取了什么的也报；基础、shared/ 出口、同一家、测试和脚本不查', () => {
  const texts = {
    ...salesSide,
    'modules/sales/web/pages.ts': "export { default as SalesPages } from './SalesPages';",
    'modules/sales/web/SalesPages.tsx': 'export default function SalesPages() { return null; }',
    'src/sample.tsx': [
      "export const P = lazy(() => import('../modules/sales/web/pages'));",
      "export const Q = lazy(() => import('../modules/sales/web/pages').then((m) => ({ default: m.SalesPages })));",
    ].join('\n'),
    'modules/overview/server/sample.ts': "import * as sales from '../../sales/server/index.js';\nuse(sales);",
    'modules/flow/server/allowed.ts': [
      "import { Store } from '../../core/server/index.js';",
      "import { orderStatuses } from '../../sales/shared/index.js';",
    ].join('\n'),
    'modules/sales/web/Own.tsx': "import { loose } from '../server/index.js';",
    'tests/business/sample.test.ts': "import { loose } from '../../modules/sales/server/index.js';",
    'scripts/sample.ts': "import { loose } from '../modules/sales/server/index.js';",
  };
  assert.deepEqual(
    socketUseViolations(project(texts)).map((v) => [v.file, v.module, v.what]),
    [
      ['modules/overview/server/sample.ts', '业务总览', '看不出用了 客户产品订单 的哪些名字：use(sales)'],
      ['src/sample.tsx', '装配', '用了 客户产品订单 的 default，不是插座'],
      ['src/sample.tsx', '装配', '用了 客户产品订单 的 SalesPages，不是插座'],
    ],
  );
});

test('第 1 条和基线比：新出现的被拦，修好的要改小基线', () => {
  const input = (names: string) => project({ ...salesSide, 'modules/flow/server/sample.ts': `import { ${names} } from '../../sales/server/index.js';` });
  const before = socketUseViolations(input('loose'));
  const after = socketUseViolations(input('loose, helper'));
  assert.deepEqual(compareEntries(after, before).fresh.map((v) => v.what), ['用了 客户产品订单 的 helper，不是插座']);
  assert.equal(compareEntries(before, after).gone.length, 1);
});

/** 单据流转的出口：一个插座值、一个插座类型，和服务类、实现里的数据形状 */
const flowSide = {
  'modules/flow/server/sockets/flow-reads.ts': 'export type FlowReads = { list: () => number[] };\nexport type FlowRow = { id: number };',
  'modules/flow/server/service.ts': [
    "import type { FlowReads } from './sockets/flow-reads.js';",
    'export class FlowService {}',
    'export type FlowDraft = { id: number };',
    'export const flowReads: FlowReads = build();',
  ].join('\n'),
  'modules/flow/server/index.ts': [
    "export { FlowService, flowReads, type FlowDraft } from './service.js';",
    "export type { FlowRow } from './sockets/flow-reads.js';",
  ].join('\n'),
  'modules/flow/shared/index.ts': 'export type Status = string;',
};

const goodSocket = [
  "import type { DatabaseSync } from 'node:sqlite';",
  "import type { z } from 'zod';",
  "import { type Status } from '../../shared/index.js';",
  "import type { Other } from './sales-shapes.js';",
  "import type { FlowRow } from '../../../flow/server/index.js';",
  'export type SalesForFlow = { read: (db: DatabaseSync) => z.infer<Other>; status: Status; flow: FlowRow };',
  "interface Inner { y: import('../../../flow/shared/index.js').Y }",
].join('\n');

test('第 2 条：插座文件只有类型、只用 import type，引本模块 shared/、同目录、别的模块出口、node: 和 zod 都放过', () => {
  const texts = { ...flowSide, [SALES_SOCKET]: goodSocket, 'modules/sales/server/sockets/sales-shapes.ts': 'export type Other = { id: number };' };
  assert.deepEqual(socketRuleViolations(project(texts)).files, []);
});

test('第 2 条：类型以外的语句、不全是类型的 import、引本模块实现或别家内部或包、文件名和位置不对，一处一条', () => {
  const bad = [
    "import { Status } from '../../shared/index.js';",
    "import first, { type Kind } from '../../shared/index.js';",
    "import '../../shared/index.js';",
    "export type { Other } from './sales-shapes.js';",
    'export const x = 1;',
    'export function f() {}',
    'enum E {}',
    "import type { Order } from '../orders.js';",
    "import type { Own } from '../index.js';",
    "import type { Doc } from '../../../flow/server/documents/base.js';",
    "import type { React } from 'react';",
    "type T = import('../records.js').Row;",
  ].join('\n');
  const texts = {
    [SALES_SOCKET]: bad,
    'modules/sales/server/sockets/sales-shapes.ts': 'export type Other = { id: number };',
    'modules/sales/server/sockets/SalesShapes.ts': 'export type A = 1;',
    'modules/sales/web/sockets/nested/x.ts': 'export type B = 1;',
  };
  const found = socketRuleViolations(project(texts)).files;
  const at = (file: string) => found.filter((v) => v.file === file).map((v) => v.line + ' ' + whats([v])[0]);
  const typesOnly = '插座文件只写 type、interface，实现放在模块里、用类型标注对上插座';
  const importType = '插座文件只用 import type 引类型';
  const notImpl = (target: string) => '引了 ' + target + '：插座文件只引本模块 shared/、同一个 sockets/ 目录、别的模块出口，不引本模块的实现';
  assert.deepEqual(at(SALES_SOCKET), [
    '1 ' + importType, '2 ' + importType, '3 ' + importType, '4 ' + typesOnly, '5 ' + typesOnly, '6 ' + typesOnly, '7 ' + typesOnly,
    '8 ' + notImpl('modules/sales/server/orders.ts'), '9 ' + notImpl('modules/sales/server/index.ts'),
    '10 ' + notImpl('modules/flow/server/documents/base.ts'), '11 引了包 react：插座文件只引 node: 内置和 zod',
    '12 ' + notImpl('modules/sales/server/records.ts'),
  ]);
  const misplaced = '1 插座文件直接放在 sockets/ 下，名字小写连字符、.ts（插座值名的连字符写法）';
  assert.deepEqual(at('modules/sales/server/sockets/SalesShapes.ts'), [misplaced]);
  assert.deepEqual(at('modules/sales/web/sockets/nested/x.ts'), [misplaced]);
  assert.deepEqual(at('modules/sales/server/sockets/sales-shapes.ts'), []);
});

test('第 10 条：插座文件里别家出口的插座类型、插座值、shared/ 出口和基础的放过；服务类、实现类型、整个出口各报一条', () => {
  const socket = [
    "import type { FlowService, FlowDraft, flowReads, FlowRow } from '../../../flow/server/index.js';",
    "import type { Status } from '../../../flow/shared/index.js';",
    "import type { UiComponent } from '../../../core/web/index.js';",
    'export type SalesForFlow = {',
    '  reads: typeof flowReads; row: FlowRow; status: Status; ui: UiComponent; service: FlowService; draft: FlowDraft;',
    '};',
  ].join('\n');
  const PARTS = 'modules/sales/web/sockets/sales-parts.ts';
  const parts = [
    "import type * as flow from '../../../flow/server/index.js';",
    'export type SalesParts = {',
    "  reads: typeof import('../../../flow/server/index.js').flowReads; service: import('../../../flow/server/index.js').FlowService;",
    "  draft: flow.FlowDraft; whole: typeof import('../../../flow/server/index.js');",
    '};',
  ].join('\n');
  // 插座文件归第 10 条，第 1 条不再报
  const texts = { ...flowSide, [SALES_SOCKET]: socket, [PARTS]: parts };
  assert.deepEqual(socketUseViolations(project(texts)), []);
  const found = socketRuleViolations(project(texts)).exposed;
  const leak = (name: string) => '插座露出了 单据流转 的 ' + name + '，不是它的插座：插座里别家的东西只用它的插座类型、插座值或 shared/ 出口里的名字';
  const unclear = '看不出插座用了 单据流转 的哪些名字：' + "whole: typeof import('../../../flow/server/index.js');" + '，写成 import type { 名字 }';
  assert.deepEqual(found.map((v) => [v.file.slice('modules/sales/'.length), v.line, whats([v])[0]]), [
    ['server/sockets/sales-for-flow.ts', 1, leak('FlowDraft')],
    ['server/sockets/sales-for-flow.ts', 1, leak('FlowService')],
    ['web/sockets/sales-parts.ts', 1, leak('FlowDraft')],
    ['web/sockets/sales-parts.ts', 3, leak('FlowService')],
    ['web/sockets/sales-parts.ts', 4, unclear],
  ]);
  assert.ok(found.every((v) => v.module === '客户产品订单'));
});

const FACTS_SOCKET = 'modules/finance-facts/server/sockets/finance-facts.ts';
const FACTS_TESTS = 'modules/finance-facts/tests/sockets/';
/** 财务取数：一个插座值，插座类型套着几层 */
const factsSide = {
  [FACTS_SOCKET]: [
    'type Range = { from: string; to: string };',
    'type Stock = { kinds: readonly string[]; movements: (r: Range) => number[]; nested: { deep: () => void } };',
    'interface Base { ping(): void }',
    'export interface FinanceFacts extends Base {',
    '  stock: Stock;',
    '  orders: { between(r: Range): number[] } & { count: () => number };',
    '  parties: { names: () => string[]; options: () => string[] };',
    "  'quoted-name': () => void;",
    '}',
  ].join('\n'),
  'modules/finance-facts/server/index.ts':
    "import type { FinanceFacts } from './sockets/finance-facts.js';\nexport const financeFacts: FinanceFacts = build();\nexport const other = 1;",
};

test('第 3 条：插座值没有验收测试的报；对上最长的插座文件名，对不上的报（辅助文件要带 -<组>）', () => {
  const none = socketRuleViolations(project(factsSide)).place;
  assert.deepEqual(whats(none), [
    '插座值 financeFacts 没有验收测试：在 ' + FACTS_TESTS + ' 放 finance-facts.test.ts 或 finance-facts-<组>.test.ts',
  ]);
  assert.deepEqual([none[0].file, none[0].line, none[0].module], [FACTS_SOCKET, 4, '财务取数']);
  const texts = {
    ...factsSide,
    'modules/finance-facts/server/sockets/finance-facts-extra.ts': 'export type Extra = { a: () => void };',
    [FACTS_TESTS + 'finance-facts-extra.test.ts']: '',
    [FACTS_TESTS + 'finance-facts-helpers.ts']: '',
    [FACTS_TESTS + 'finance-facts.ts']: '',
    [FACTS_TESTS + 'stray.test.ts']: '',
  };
  const found = socketRuleViolations(project(texts)).place;
  const stray = [FACTS_TESTS + 'finance-facts.ts', FACTS_TESTS + 'stray.test.ts'];
  assert.deepEqual(found.map((v) => v.file), [FACTS_SOCKET, ...stray]);
  const grouped = { ...texts, [FACTS_TESTS + 'finance-facts-stock.test.ts']: '' };
  assert.deepEqual(socketRuleViolations(project(grouped)).place.map((v) => v.file), stray);
});

test('第 4 条：验收测试只经本模块出口，内部文件（含类型、动态加载、本模块别的测试）和看不出的加载都报', () => {
  const tests = [
    "import { financeFacts } from '../../server/index.js';",
    "import { financeSources } from '../../shared/index.js';",
    "import { actor } from '../../../../tests/support/actor-fixture.js';",
    "import { help } from './finance-facts-helpers.js';",
    "import { orders } from '../../server/orders.js';",
    "import type { Party } from '../../server/parties.js';",
    "const stock = await import('../../server/stock-movements.js');",
    "const name = pick();\nconst loaded = await import('../../server/' + name);",
    "import { shared } from '../helpers.js';",
  ].join('\n');
  const texts = {
    ...factsSide,
    [FACTS_TESTS + 'finance-facts.test.ts']: tests,
    [FACTS_TESTS + 'finance-facts-helpers.ts']: "export const help = 1;",
    'modules/finance-facts/tests/helpers.ts': 'export const shared = 1;',
  };
  const found = socketRuleViolations(project(texts)).references;
  const inner = (f: string) => '引了本模块内部文件 ' + f + '：验收测试只经模块出口拿插座值，重写模块后照跑才能证明插对';
  assert.deepEqual(found.map((v) => v.line + ' ' + whats([v])[0]), [
    '5 ' + inner('modules/finance-facts/server/orders.ts'),
    '6 ' + inner('modules/finance-facts/server/parties.ts'),
    '7 ' + inner('modules/finance-facts/server/stock-movements.ts'),
    "9 看不出加载哪个文件（'../../server/' + name）：验收测试只经模块出口拿插座值，路径写成字面量",
    '10 ' + inner('modules/finance-facts/tests/helpers.ts'),
  ]);
});

test('第 5 条：插座类型逐层展开出叶子，验收测试合起来经别名、解构、命名空间点到的算，没点到的逐条报路径', () => {
  const texts = {
    ...factsSide,
    [FACTS_TESTS + 'finance-facts-stock.test.ts']: [
      "import { financeFacts } from '../../server/index.js';",
      "import * as exit from '../../server/index.js';",
      'financeFacts.ping();',
      'const stock = financeFacts.stock;',
      "stock.movements({ from: '', to: '' });",
      'const { nested: { deep } } = stock;',
      'deep();',
      'exit.financeFacts.orders.between(range);',
      'function later() { return late.count(); }',
      'const late = financeFacts.orders;',
      // 同名的参数不是引进来的插座值
      'function shadow(financeFacts: Other) { return financeFacts.stock.kinds; }',
    ].join('\n'),
    [FACTS_TESTS + 'finance-facts-parties.test.ts']: [
      "import { financeFacts as facts } from '../../server/index.js';",
      'const { parties } = facts;',
      'parties.names();',
      "(facts as Other)['quoted-name']();",
    ].join('\n'),
  };
  const found = socketRuleViolations(project(texts)).members;
  assert.deepEqual(whats(found), ['stock.kinds', 'parties.options'].map((p) =>
    '插座 financeFacts.' + p + ' 验收测试里没点到：在 ' + FACTS_TESTS + ' 的验收测试里从 financeFacts 点出来测'));
  assert.deepEqual(found.map((v) => [v.file, v.line]), [[FACTS_SOCKET, 2], [FACTS_SOCKET, 7]]);
});

const OPS = 'modules/operations/server/';
/** 采购库存（分了层，sockets/ 登记在最下一层，第 9 条放过）：一个起名对的插座、一个文件里两个插座，出口转出一个插座值的类型和一个纯数据形状 */
const opsSide = {
  [OPS + 'sockets/stock-reads.ts']: 'export type StockReads = { a: () => void };\nexport type Shape = { id: number };',
  [OPS + 'sockets/purchase-view.ts']: 'export interface PurchaseWindow { b(): void }\nexport type ArrivalReads = { c: () => void };',
  'modules/operations/schema/sockets/stock-columns.ts': 'export type StockColumns = { names: string[] };',
  [OPS + 'facade.ts']: [
    "import type { StockReads } from './sockets/stock-reads.js';",
    "import type { PurchaseWindow, ArrivalReads } from './sockets/purchase-view.js';",
    'export const stockReads: StockReads = build();',
    'export const purchaseReads: PurchaseWindow = build();',
    'export const arrivalReads: ArrivalReads = build();',
  ].join('\n'),
  [OPS + 'index.ts']: [
    "export { stockReads, purchaseReads, arrivalReads } from './facade.js';",
    "export type { Shape, StockReads as Reads } from './sockets/stock-reads.js';",
  ].join('\n'),
};

/** 基础（分了层，sockets/ 没登记进最下一层）：只放一个纯数据形状，第 9 条要报 */
const CORE_SOCKET = 'modules/core/server/sockets/clock-shape.ts';
const coreSide = { [CORE_SOCKET]: 'export type ClockShape = { at: string };' };

test('第 6–9 条：转出插座值的类型、名字对不上值名、一个文件两个插座、分层模块里不在最下一层的报；纯数据形状、最下一层、没分层的放过', () => {
  const found = socketRuleViolations(project({ ...factsSide, ...opsSide, ...coreSide }));
  const show = (list: { file: string; line: number; what: string }[]) => list.map((v) => v.file.slice(OPS.length) + ':' + v.line + ' ' + whats([v])[0]);
  assert.deepEqual(show(found.exported), [
    'index.ts:2 出口转出了插座值 stockReads 的类型 Reads：插座类型不进出口，用的一方写 typeof stockReads，要起名的形状在自己那边取；只有不挂在值上的纯数据形状才导出类型名',
  ]);
  assert.deepEqual(show(found.naming).sort(), [
    'sockets/purchase-view.ts:1 插座值 purchaseReads 的类型要叫 PurchaseReads（现在叫 PurchaseWindow）：插座类型名是值名首字母大写',
    'sockets/purchase-view.ts:1 插座值 purchaseReads 的插座文件要叫 purchase-reads.ts（现在是 purchase-view.ts）：插座文件名是值名的连字符写法',
    'sockets/purchase-view.ts:2 插座值 arrivalReads 的插座文件要叫 arrival-reads.ts（现在是 purchase-view.ts）：插座文件名是值名的连字符写法',
  ].sort());
  assert.deepEqual(show(found.single), [
    'sockets/purchase-view.ts:2 这个插座文件已有插座 PurchaseWindow，ArrivalReads（插座值 arrivalReads）另放 sockets/arrival-reads.ts：一个插座文件只放一个插座',
  ]);
  assert.deepEqual(found.layer.map((v) => v.file + ':' + v.line + ' ' + whats([v])[0]), [
    CORE_SOCKET + ':1 分了层的模块 基础 的插座文件要落在最下一层“请求和报错”：在 tests/checks/module-map.ts 把 ' +
      'modules/core/server/sockets/ 加进这个模块 layers 的第一层（模块里谁都能引插座）',
  ]);
  assert.ok([...found.exported, ...found.naming, ...found.single].every((v) => v.module === '采购库存'));
  assert.ok(found.layer.every((v) => v.module === '基础'));
});

test('真实项目：第 1 条只用插座，和基线比只许变少', () => {
  assert.deepEqual(baselineProblems(followupBaseline.sockets, socketUseViolations(projectSocketInput())), [], HOW);
});

test('第 11 条：同一个模块服务端和前端的插座值同名报前端那个，改名后放过；不同模块同名不管', () => {
  const sides = (webName: string) => ({
    'modules/sales/server/sockets/sales-for-overview.ts': 'export type SalesForOverview = { a: () => void };',
    'modules/sales/server/index.ts': "import type { SalesForOverview } from './sockets/sales-for-overview.js';\nexport const salesForOverview: SalesForOverview = build();",
    ['modules/sales/web/sockets/' + webName.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + '.ts']: 'export type ' + webName[0].toUpperCase() + webName.slice(1) + ' = { b: () => void };',
    'modules/sales/web/index.ts': 'import type { ' + webName[0].toUpperCase() + webName.slice(1) + " } from './sockets/" + webName.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()) + ".js';\nexport const " + webName + ': ' + webName[0].toUpperCase() + webName.slice(1) + ' = build();',
    'modules/lifecycle/web/sockets/sales-for-overview.ts': 'export type SalesForOverview = { c: () => void };',
    'modules/lifecycle/web/index.ts': "import type { SalesForOverview } from './sockets/sales-for-overview.js';\nexport const salesForOverview: SalesForOverview = build();",
  });
  const found = socketRuleViolations(project(sides('salesForOverview'))).sameName;
  assert.deepEqual(found.map((v) => v.file + ':' + v.line + ' ' + whats([v])[0]), [
    'modules/sales/web/sockets/sales-for-overview.ts:1 插座值 salesForOverview 和本模块别的层的插座值同名：服务端的用原名，' +
      '前端的叫 salesWebForOverview（<提供方>WebFor<使用方>），文件、类型和验收测试跟着改',
  ]);
  assert.deepEqual(socketRuleViolations(project(sides('salesWebForOverview'))).sameName, []);
});

/** 单据流转的服务端插座值 server 和 flowForImport、前端插座值 web、共用层的值 shared 和 flowInput */
function layeredFlow(server: string, web: string, shared: string) {
  const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());
  const upper = (name: string) => name[0].toUpperCase() + name.slice(1);
  const socket = (side: string, name: string) => ({
    ['modules/flow/' + side + '/sockets/' + kebab(name) + '.ts']: 'export type ' + upper(name) + ' = { a: () => void };',
  });
  const exit = (side: string, names: string[]) => ({
    ['modules/flow/' + side + '/index.ts']: names.map((n) => 'import type { ' + upper(n) + " } from './sockets/" + kebab(n) + ".js';").join('\n') +
      '\n' + names.map((n) => 'export const ' + n + ': ' + upper(n) + ' = build();').join('\n'),
  });
  return project({
    ...socket('server', server), ...socket('server', 'flowForImport'), ...exit('server', [server, 'flowForImport']),
    ...socket('web', web), ...exit('web', [web]),
    'modules/flow/shared/index.ts': 'export const ' + shared + ' = {};\nexport const flowInput = {};',
  });
}

test('第 11 条：服务端插座值带 Server、前端的不标 Web、共用层的和服务端同名或不标 Shared 都报；照规矩起名放过', () => {
  const named = layeredFlow;
  const found = socketRuleViolations(named('flowServerForApp', 'flowWebForApp', 'flowForImport')).sameName;
  assert.deepEqual(found.map((v) => v.file + ':' + v.line + ' ' + whats([v])[0]), [
    'modules/flow/server/sockets/flow-server-for-app.ts:1 服务端插座值 flowServerForApp 改叫 flowForApp：服务端的用原名，' +
      '前端的叫 <提供方>WebFor<使用方>，共用层的叫 <提供方>SharedFor<使用方>，文件、类型和验收测试跟着改',
    'modules/flow/shared/index.ts:1 共用层的值 flowForImport 和本模块服务端的插座值同名：改叫 flowSharedForImport（服务端的用原名，' +
      '前端的叫 <提供方>WebFor<使用方>，共用层的叫 <提供方>SharedFor<使用方>），文件和用的地方跟着改',
  ]);
  assert.deepEqual(whats(socketRuleViolations(named('flowForApp', 'flowSharedForApp', 'flowWebForImport')).sameName), [
    '共用层的值 flowWebForImport 标的层不对：改叫 flowSharedForImport（服务端的用原名，前端的叫 <提供方>WebFor<使用方>，' +
      '共用层的叫 <提供方>SharedFor<使用方>），文件和用的地方跟着改',
    '前端插座值 flowSharedForApp 改叫 flowWebForApp：服务端的用原名，前端的叫 <提供方>WebFor<使用方>，' +
      '共用层的叫 <提供方>SharedFor<使用方>，文件、类型和验收测试跟着改',
  ]);
  assert.deepEqual(socketRuleViolations(named('flowForApp', 'flowWebForApp', 'flowSharedForImport')).sameName, []);
});

test('第 11 条：共用层的值和本模块前端的插座值同名，两个都报（前端叫 WebFor、共用层叫 SharedFor）；照规矩起名放过', () => {
  const found = socketRuleViolations(layeredFlow('flowForApp', 'flowForOverview', 'flowForOverview')).sameName;
  assert.deepEqual(found.map((v) => v.file + ':' + v.line + ' ' + whats([v])[0]), [
    'modules/flow/shared/index.ts:1 共用层的值 flowForOverview 和本模块前端的插座值同名：改叫 flowSharedForOverview（服务端的用原名，' +
      '前端的叫 <提供方>WebFor<使用方>，共用层的叫 <提供方>SharedFor<使用方>），文件和用的地方跟着改',
    'modules/flow/web/sockets/flow-for-overview.ts:1 前端插座值 flowForOverview 和本模块共用层的值同名：改叫 flowWebForOverview（服务端的用原名，' +
      '前端的叫 <提供方>WebFor<使用方>，共用层的叫 <提供方>SharedFor<使用方>），文件、类型和验收测试跟着改',
  ]);
  assert.deepEqual(socketRuleViolations(layeredFlow('flowForApp', 'flowWebForOverview', 'flowSharedForOverview')).sameName, []);
  // 前端不标 Web、共用层也没有同名的，不报
  assert.deepEqual(socketRuleViolations(layeredFlow('flowForApp', 'flowForOverview', 'flowSharedForImport')).sameName, []);
});

test('真实项目：第 2–11 条（插座文件的写法、验收测试、出口、起名、一个文件一个、分层、露出别家实现、各层不同名）一条都没有', () => {
  const found = socketRuleViolations(projectSocketInput());
  const lines = Object.values(found).flat().map((v) => v.file + ':' + v.line + ' ' + v.what);
  assert.deepEqual(lines, []);
});
