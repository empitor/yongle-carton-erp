// 插座露出整个服务的绕法样例（第 13 条 module-sockets-wide.ts，第 14、15 条 module-sockets-wide.ts、module-sockets.ts；
// 规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”）：typeof 局部值、换名转出、shared/ 的值和函数落到类、
// 类型参数作用范围以外的同名、业务模块直接引给装配的插座值。拦什么、为什么、怎么改见 module-sockets.test.ts 开头。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hiddenSalesUses, project } from './module-sockets-fixture.js';
import { projectSocketInput, socketRuleViolations } from './module-sockets.js';

const SVC = 'export class Service { x() {} }\n';
const app = 'export const salesForApp: SalesForApp<Manager> = build();';
const arg = (a: string) => 'export const salesForAssistant: SalesForAssistant<' + a + '> = build();';

/** 客户产品订单：给别家的插座 SalesForAssistant、给装配的 SalesForApp、窄形状 Narrow，实现里一个类 Manager */
const entry = (lines: string[], sharedExtra = '', implExtra = '') => ({
  'modules/core/server/index.ts': 'export class Store {}',
  'modules/sales/shared/index.ts': 'export type Status = string;\n' + sharedExtra,
  'modules/sales/server/sockets/sales-for-assistant.ts': 'export type SalesForAssistant<Own> = { own: () => Own };',
  'modules/sales/server/sockets/sales-for-app.ts': 'export type SalesForApp<Own> = { own: () => Own };',
  'modules/sales/server/sockets/narrow.ts': 'export type Narrow = { read: () => number };',
  'modules/sales/server/impl.ts': 'export class Manager { all() {} }\n' + implExtra,
  'modules/sales/server/index.ts': [
    "import type { SalesForAssistant } from './sockets/sales-for-assistant.js';",
    "import type { SalesForApp } from './sockets/sales-for-app.js';",
    "import type { Narrow } from './sockets/narrow.js';",
    "import type { Manager } from './impl.js';",
    ...lines,
  ].join('\n'),
});

/** 插座文件里直接写 */
const socketFile = (body: string, sharedExtra: string, imports: string) => ({
  'modules/core/server/index.ts': 'export class Store {}',
  'modules/sales/shared/index.ts': 'export type Status = string;\n' + sharedExtra,
  'modules/sales/server/sockets/sales-for-flow.ts': imports + '\nexport type SalesForFlow = ' + body + ';',
});

const fromShared = (name: string) => "import type { " + name + " } from '../shared/index.js';";
const sharedClass = '业务模块 shared/ 里写了类 Service';
/** 样例：说明、文件、该报的一句（null 是合规） */
const cases: [string, Record<string, string>, string | null][] = [
  ['窄形状', entry([app, arg('{ reads: Narrow; s: Status }'), fromShared('Status')]), null],
  ['给装配的自己填类', entry([app, arg('Narrow')]), null],
  ['直接填类', entry([app, arg('Manager')]), '露出了整个服务：类 Manager'],
  ['没出口的局部值标给装配的类型，再 typeof', entry([
    'const hidden: SalesForApp<Manager> = build();', 'export const salesForApp: SalesForApp<Manager> = hidden;', arg('typeof hidden'),
  ]), '给装配的插座值 typeof hidden'],
  ['给装配的换局部名、转出时改回', entry([
    'const appSocket: SalesForApp<Manager> = build();', 'export { appSocket as salesForApp };', arg('ReturnType<typeof appSocket.own>'),
  ]), '给装配的插座值 typeof appSocket.own'],
  ['没出口的局部值标别家用的插座类型、填类，再 typeof', entry([app, 'const inner: SalesForAssistant<Manager> = build();', arg('{ m: typeof inner }')]),
    '插座值 typeof inner 的标注里的类 Manager'],
  ['实现文件里导出的值标插座类型、填类，再 typeof', entry([app, "import type { inner } from './impl.js';", arg('ReturnType<typeof inner.own>')], '',
    "import type { SalesForAssistant } from './sockets/sales-for-assistant.js';\nexport const inner: SalesForAssistant<Manager> = build();"),
  '插座值 typeof inner.own 的标注里的类 Manager'],
  ['infer 的假分支落到外面的类', entry([app, arg('string extends { a: infer Manager } ? never : Manager')]), '露出了整个服务：类 Manager'],
  ['共用层的值是类的实例', entry([app, fromShared('one'), arg('{ s: typeof one }')], SVC + 'export const one = new Service();'), sharedClass],
  ['共用层的值标注成类', entry([app, fromShared('one'), arg('{ s: typeof one }')], SVC + 'export const one: Service = build();'), sharedClass],
  ['共用层的函数返回类的实例', entry([app, fromShared('make'), arg('ReturnType<typeof make>')], SVC + 'export function make() { return new Service(); }'), sharedClass],
  ['共用层的函数返回类型写成类', entry([app, fromShared('make'), arg('ReturnType<typeof make>')], SVC + 'export function make(): Service { return build(); }'), sharedClass],
  ['共用层的函数参数是类', entry([app, fromShared('take'), arg('Parameters<typeof take>[0]')], SVC + 'export function take(s: Service): void {}'), sharedClass],
  ['共用层的类表达式常量取 prototype', entry([app, fromShared('Klass'), arg("(typeof Klass)['prototype']")], 'export const Klass = class { x() {} };'),
    '业务模块 shared/ 里写了类 （类表达式）'],
  ['共用层的箭头函数常量返回类', entry([app, fromShared('mk'), arg('ReturnType<typeof mk>')], SVC + 'export const mk = () => new Service();'), sharedClass],
  ['共用层的对象常量里夹实例', entry([app, fromShared('kit'), arg("(typeof kit)['svc']")], SVC + 'export const kit = { svc: new Service() };'), sharedClass],
  ['共用层的字面量常量', entry([app, fromShared('KINDS'), arg('{ kind: (typeof KINDS)[number] }')], "export const KINDS = ['a', 'b'] as const;"), null],
  ['共用层的函数写了窄的参数和返回类型', entry([app, fromShared('label'), arg('{ label: ReturnType<typeof label> }')],
    'export function label(s: Status): string { return s; }'), null],
  ['映射类型的键名和类同名，映射类型外面用到类', entry([app, arg("{ [Manager in 'a']: 1 } & { m: Manager }")]), '露出了整个服务：类 Manager'],
  ['映射类型的键名和类同名，约束里用到外面的类', entry([app, arg('{ [Manager in keyof Manager]: 1 }')]), '露出了整个服务：类 Manager'],
  ['函数类型的类型参数和类同名，函数外面用到类', entry([app, arg('{ f: <Manager>(x: Manager) => void; m: Manager }')]), '露出了整个服务：类 Manager'],
  ['插座文件里用共用层的字面量常量', socketFile('{ kind: (typeof KINDS)[number] }', "export const KINDS = ['a', 'b'] as const;",
    "import type { KINDS } from '../../shared/index.js';"), null],
  ['插座文件里 typeof 共用层的实例', socketFile('{ s: typeof one }', SVC + 'export const one = new Service();',
    "import type { one } from '../../shared/index.js';"), sharedClass],
  ['插座文件里 ReturnType<typeof 共用层函数>，函数返回类', socketFile('{ s: ReturnType<typeof make> }', SVC + 'export function make() { return new Service(); }',
    "import type { make } from '../../shared/index.js';"), sharedClass],
  ['插座文件里 infer 的假分支', socketFile('{ s: string extends { a: infer Service } ? never : Service }', SVC,
    "import type { Service } from '../../shared/index.js';"), '露出了整个服务：类 Service'],
];

test('第 13、14 条：typeof 局部值、换名转出、shared/ 的值落到类、类型参数作用范围以外的同名都报，窄形状和共用层的字面量放过', () => {
  for (const [what, files, expect] of cases) {
    const found = socketRuleViolations(project(files), ['wide', 'wideArguments', 'sharedClasses']);
    const all = [...found.wide, ...found.wideArguments, ...found.sharedClasses].map((v) => v.what);
    if (expect === null) assert.deepEqual(all, [], what);
    else assert.ok(all.some((w) => w.includes(expect)), what + '：该报“' + expect + '”，实际：' + JSON.stringify(all));
  }
});

test('第 15 条：给装配的插座值（按标注的插座类型名认，换名也认）只有装配、提供方自己和测试引，别家的源码换名、整包引都报', () => {
  const user = (name: string) => "import { salesWiring } from '../../sales/server/index.js';\n" + name;
  const files = {
    'modules/sales/server/sockets/sales-for-app.ts': 'export type SalesForApp<Own> = { own: () => Own };',
    'modules/sales/server/impl.ts': 'export class Manager { all() {} }',
    'modules/sales/server/index.ts': [
      "import type { SalesForApp as Wiring } from './sockets/sales-for-app.js';",
      "import type { Manager } from './impl.js';",
      'export const salesWiring: Wiring<Manager> = build();',
    ].join('\n'),
    'modules/sales/tests/sockets/sales-for-app.test.ts': "import { salesWiring } from '../../server/index.js';\nsalesWiring.own();",
    'server/app.ts': "import { salesWiring } from '../modules/sales/server/index.js';\nsalesWiring.own();",
    'src/main.ts': "import { salesWiring } from '../modules/sales/server/index.js';\nsalesWiring.own();",
    'modules/flow/server/use.ts': user('export const all = () => salesWiring.own().all();'),
    'modules/flow/server/renamed.ts': "import { salesWiring as s } from '../../sales/server/index.js';\ns.own();",
    'modules/flow/server/whole.ts': "import * as sales from '../../sales/server/index.js';\nsales.salesWiring.own();",
    'modules/flow/tests/use.test.ts': user('salesWiring.own();'),
  };
  const found = socketRuleViolations(project(files), ['forAppUses']).forAppUses;
  assert.deepEqual([...new Set(found.map((v) => v.file))].sort(), [
    'modules/flow/server/renamed.ts', 'modules/flow/server/use.ts', 'modules/flow/server/whole.ts',
  ], JSON.stringify(found));
  assert.match(found.find((v) => v.file === 'modules/flow/server/use.ts')?.what ?? '', /用了 .* 的 salesWiring：给装配的插座值只有装配/);
  // 路径写转义、续行、正则里的引号在前、算出来的加载：按文字粗筛不能漏
  for (const text of hiddenSalesUses('salesWiring')) {
    const esc = socketRuleViolations(project({ ...files, 'modules/flow/server/esc.ts': text }), ['forAppUses']).forAppUses;
    assert.ok(esc.some((v) => v.file === 'modules/flow/server/esc.ts'), text);
  }
});

test('真实项目：第 15 条一条都没有（第 14 条和第 2–11 条一起在 module-sockets.test.ts 算）', () => {
  const found = socketRuleViolations(projectSocketInput(), ['forAppUses']).forAppUses;
  assert.deepEqual(found.map((v) => v.file + ':' + v.line + ' ' + v.what), []);
});
