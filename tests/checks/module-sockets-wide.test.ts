// 插座露出整个服务（module-sockets 第 13 条，判定在 module-sockets-wide.ts；规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”）。
// 拦什么、为什么、怎么改见 module-sockets.test.ts 开头。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowSide, project, SALES_SOCKET, whats } from './module-sockets-fixture.js';
import { projectSocketInput, socketRuleViolations } from './module-sockets.js';

/**
 * 客户产品订单：shared/ 里一个类、一个函数、一个形状、两个套着类的别名，基础里一个类；
 * 单据流转一个插座值，和给装配的插座值 flowForApp（Own 填服务类）
 */
const wideSide = {
  'modules/sales/shared/index.ts': 'export class Service {}\nexport function make() { return { a: 1 }; }\nexport type Status = string;\n' +
    'export type Svc = Service;\nexport type Inst = InstanceType<typeof Service>;',
  'modules/core/server/index.ts': 'export class Store {}',
  ...flowSide,
  'modules/flow/server/sockets/flow-for-app.ts': 'export type FlowForApp<Own> = { own: () => Own };',
  'modules/flow/server/app.ts': "import type { FlowForApp } from './sockets/flow-for-app.js';\nimport type { FlowService } from './service.js';\n" +
    'export const flowForApp: FlowForApp<FlowService> = build();',
  'modules/flow/server/index.ts': flowSide['modules/flow/server/index.ts'] + "\nexport { flowForApp } from './app.js';",
};

test('第 13 条：插座文件里 InstanceType、typeof 整个模块、shared/ 里的类以前别的几条都查不出，现在报；窄形状、基础的类、别家插座值放过', () => {
  const socket = [
    "import type { Service, make, Status } from '../../shared/index.js';",
    "import type * as sh from '../../shared/index.js';",
    "import type { Store } from '../../../core/server/index.js';",
    "import type { flowReads } from '../../../flow/server/index.js';",
    'export type SalesForFlow = {',
    '  ok: { status: Status; row: sh.Status; store: Store; reads: typeof flowReads; made: ReturnType<typeof make> };',
    '  service: Service;',
    '  instance: () => InstanceType<typeof Service>;',
    "  whole: typeof import('../../shared/index.js');",
    '  spaced: typeof sh;',
    '  alias: Svc;',
    '  inst: Inst;',
    '  app: typeof flowForApp.own;',
    "  appIndexed: ReturnType<typeof flowForApp['own']>;",
    '};',
    "import type { Svc, Inst } from '../../shared/index.js';",
    "import type { flowForApp } from '../../../flow/server/index.js';",
  ].join('\n');
  const found = socketRuleViolations(project({ ...wideSide, [SALES_SOCKET]: socket }));
  assert.deepEqual([...found.files, ...found.exposed], []);
  const wide = (what: string) => '插座 SalesForFlow 露出了整个服务：' + what + '；插座类型写成窄形状，只用插座文件、shared/、基础里的形状、' +
    '别家的插座类型和插座值（不是给装配的）、登记过的全局类型和包（zod、node:），只露使用方真在用的成员';
  assert.deepEqual(found.wide.map((v) => v.line + ' ' + whats([v])[0]), [
    '7 ' + wide('类 Service'), '8 ' + wide('类 typeof Service'), '8 ' + wide('类的实例 InstanceType<typeof Service>'),
    '9 ' + wide("整个模块 typeof import('../../shared/index.js')"), '10 ' + wide('整个模块 typeof sh'),
    // 套在 shared/ 别名里的、给装配的插座值（含点成员）以前也查不出
    '11 ' + wide('shared/ 的 Svc 里的类 Service'),
    '12 ' + wide('shared/ 的 Inst 里的类 typeof Service'), '12 ' + wide('shared/ 的 Inst 里的类的实例 InstanceType<typeof Service>'),
    '13 ' + wide('给装配的插座值 typeof flowForApp.own'), '14 ' + wide('给装配的插座值 typeof flowForApp'),
  ]);
});

test('第 13 条：插座值标注时填的类型参数落到实现里的类、typeof 实现、整个模块以前查不出，现在报；窄形状、别家插座值、给装配的放过', () => {
  const socket = 'export type SalesForAssistant<Own> = { own: () => Own };';
  const app = 'export type SalesForApp<Own> = { own: () => Own };';
  const entry = (arg: string) => ({
    ...wideSide,
    'modules/sales/server/sockets/sales-for-assistant.ts': socket,
    'modules/sales/server/sockets/sales-for-app.ts': app,
    'modules/sales/server/sockets/narrow.ts': 'export type Narrow = { read: () => number };',
    'modules/sales/server/impl.ts': 'export class Manager {}\nexport function createService() { return new Manager(); }\n' +
      "import type { Narrow } from './sockets/narrow.js';\nexport type Own = { manager: Manager };\nexport type Fine = { reads: Narrow };\n" +
      'export const services = { manager: new Manager() };',
    'modules/sales/server/index.ts': [
      "import type { SalesForAssistant } from './sockets/sales-for-assistant.js';",
      "import type { SalesForApp } from './sockets/sales-for-app.js';",
      "import type { Manager, Own, Fine, createService } from './impl.js';",
      "import type * as impl from './impl.js';",
      "import type { Narrow } from './sockets/narrow.js';",
      "import type { Status } from '../shared/index.js';",
      "import type { Store } from '../../core/server/index.js';",
      "import type { flowReads } from '../../flow/server/index.js';",
      'export const salesForAssistant: SalesForAssistant<' + arg + '> = build();',
      'export const salesForApp: SalesForApp<Manager> = build();',
      "import type { services } from './impl.js';",
      "import type { Svc } from '../shared/index.js';",
    ].join('\n'),
  });
  const wideArgs = (arg: string) => {
    const found = socketRuleViolations(project(entry(arg)));
    assert.deepEqual([...found.files, ...found.exposed, ...found.naming], [], arg);
    return found.wideArguments.map((v) => /露出了整个服务：([^（]*)（([^）]*)）/.exec(v.what)?.slice(1).join(' @ '));
  };
  assert.deepEqual(wideArgs('{ reads: Narrow; status: Status; store: Store; flow: typeof flowReads; map: Record<string, Narrow> } & Fine'), []);
  assert.deepEqual(wideArgs('Own'), ['类 Manager @ modules/sales/server/impl.ts:4']);
  assert.deepEqual(wideArgs('ReturnType<typeof createService>'), ['实现里的 typeof createService @ modules/sales/server/index.ts:9']);
  assert.deepEqual(wideArgs('InstanceType<typeof Manager>'), [
    '类 typeof Manager @ modules/sales/server/index.ts:9', '类的实例 InstanceType<typeof Manager> @ modules/sales/server/index.ts:9',
  ]);
  assert.deepEqual(wideArgs('{ all: typeof impl }'), ['整个模块 typeof impl @ modules/sales/server/index.ts:9']);
  // 以前查不出：typeof 实现里的值点成员、经给装配的插座值转进别家插座、套在 shared/ 别名里的类；别家插座值点成员照放过
  const at9 = (what: string) => [what + ' @ modules/sales/server/index.ts:9'];
  assert.deepEqual(wideArgs('typeof services.manager'), at9('实现里的 typeof services.manager'));
  assert.deepEqual(wideArgs('{ m: typeof services.manager.all }'), at9('实现里的 typeof services.manager.all'));
  assert.deepEqual(wideArgs('typeof salesForApp'), at9('给装配的插座值 typeof salesForApp'));
  assert.deepEqual(wideArgs("ReturnType<typeof salesForApp['own']>"), at9('给装配的插座值 typeof salesForApp'));
  assert.deepEqual(wideArgs('ReturnType<typeof salesForApp.own>'), at9('给装配的插座值 typeof salesForApp.own'));
  assert.deepEqual(wideArgs('Svc'), at9('shared/ 的 Svc 里的类 Service'));
  assert.deepEqual(wideArgs('{ list: typeof flowReads.list }'), []);
});

test('第 13 条认得的才放行：换名、别名套几层、泛型、typeof 链、转出、下标、extends、import 类型、没登记的包和全局类型都报', () => {
  const side = {
    ...wideSide,
    'modules/sales/shared/index.ts': wideSide['modules/sales/shared/index.ts'] +
      "\nexport type Deep = Mid;\ntype Mid = { s: Service };\nexport type Box<T> = { v: T };\nexport { Inner as Renamed } from './inner.js';",
    'modules/sales/shared/inner.ts': 'export class Inner {}',
  };
  const socket = [
    "import type { Service as S, Deep, Box, Renamed, Status } from '../../shared/index.js';",
    "import type * as sh from '../../shared/index.js';",
    "import type { Thing } from 'some-package';",
    "import type { flowReads } from '../../../flow/server/index.js';",
    'export interface SalesForFlow extends S {',
    '  renamed: S; deep: Deep; boxed: Box<Renamed>; member: typeof sh.Service; picked: Pick<Deep, "s">["s"];',
    "  imported: import('../../shared/index.js').Service; pkg: Thing; win: Window;",
    '  fine: Box<Status>; reads: typeof flowReads.list; mapped: { [K in "a"]: K }; inferred: Deep extends { s: infer X } ? X : never;',
    '}',
  ].join('\n');
  const found = socketRuleViolations(project({ ...side, [SALES_SOCKET]: socket }), ['wide']);
  const what = found.wide.map((v) => /露出了整个服务：([^；]*)；/.exec(v.what)?.[1]).sort();
  assert.deepEqual(what, [
    "类 import('../../shared/index.js').Service",
    '类 Renamed', '类 S', '类 S', '类 typeof sh.Service',
    'shared/ 的 Deep 里的类 Service', 'shared/ 的 Deep 里的类 Service', 'shared/ 的 Deep 里的类 Service',
    '认不出的 Thing（包里的，只认 zod 和 node: 内置模块）', '认不出的 Window',
  ].sort());
});

test('第 13 条类型参数里认得的才放行：typeof import 实现里的值、别名套泛型、换名的实现类都报', () => {
  const files = {
    ...wideSide,
    'modules/sales/server/sockets/sales-for-assistant.ts': 'export type SalesForAssistant<Own> = { own: () => Own };',
    'modules/sales/server/impl.ts': 'export class Manager {}\nexport const services = { manager: new Manager() };\nexport type Wrap<T> = { inner: T };',
    'modules/sales/server/index.ts': [
      "import type { SalesForAssistant } from './sockets/sales-for-assistant.js';",
      "import type { Manager as M, Wrap } from './impl.js';",
      "export const salesForAssistant: SalesForAssistant<{ a: typeof import('./impl.js').services; b: Wrap<M>; c: Wrap<string> }> = build();",
    ].join('\n'),
  };
  const found = socketRuleViolations(project(files), ['wideArguments']);
  assert.deepEqual(found.wideArguments.map((v) => /露出了整个服务：([^（]*)（/.exec(v.what)?.[1]).sort(), [
    "实现里的 typeof import('./impl.js').services", '类 M',
  ]);
});
const shown = (list: { file: string; line: number; what: string }[]) => list.map((v) => v.file + ':' + v.line + ' ' + v.what);

test('真实项目：第 13 条插座值标注时填的类型参数一条都没有', () => {
  assert.deepEqual(shown(socketRuleViolations(projectSocketInput(), ['wideArguments']).wideArguments), []);
});
