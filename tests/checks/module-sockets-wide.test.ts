// 插座露出整个服务（module-sockets 第 13 条，判定在 module-sockets-wide.ts；规则见 docs/架构/插座.md“插座：模块之间只经插座沟通”）。
// 拦什么、为什么、怎么改见 module-sockets.test.ts 开头。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowSide, project, SALES_SOCKET, whats } from './module-sockets-fixture.js';
import { projectSocketInput, socketRuleViolations } from './module-sockets.js';

/** 客户产品订单：shared/ 里一个类、一个函数、一个形状，基础里一个类，单据流转一个插座值 */
const wideSide = {
  'modules/sales/shared/index.ts': 'export class Service {}\nexport function make() { return { a: 1 }; }\nexport type Status = string;',
  'modules/core/server/index.ts': 'export class Store {}',
  ...flowSide,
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
    '};',
  ].join('\n');
  const found = socketRuleViolations(project({ ...wideSide, [SALES_SOCKET]: socket }));
  assert.deepEqual([...found.files, ...found.exposed], []);
  const wide = (what: string) => '插座 SalesForFlow 露出了整个服务：' + what + '；插座类型写成窄形状，只露使用方真在用的成员';
  assert.deepEqual(found.wide.map((v) => v.line + ' ' + whats([v])[0]), [
    '7 ' + wide('类 Service'), '8 ' + wide('类 typeof Service'), '8 ' + wide('类的实例 InstanceType<typeof Service>'),
    '9 ' + wide("整个模块 typeof import('../../shared/index.js')"), '10 ' + wide('整个模块 typeof sh'),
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
      "import type { Narrow } from './sockets/narrow.js';\nexport type Own = { manager: Manager };\nexport type Fine = { reads: Narrow };",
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
});

const shown = (list: { file: string; line: number; what: string }[]) => list.map((v) => v.file + ':' + v.line + ' ' + v.what);

// 待定：importForAssistant 的 Own 填的是识别导入总入口 ImportManager、ImportExecutionService、ReceiptAi 三个类（助手原样转交），
// 要换成窄形状，归壬路（识别导入、助手的服务端插座值收口），等主会话定
test('真实项目：第 13 条插座值标注时填的类型参数一条都没有', { todo: '等主会话定 importForAssistant 的 Own 怎么改窄' }, () => {
  assert.deepEqual(shown(socketRuleViolations(projectSocketInput()).wideArguments), []);
});
