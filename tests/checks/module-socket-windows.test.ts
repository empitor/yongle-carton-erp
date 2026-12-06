// 插座值收口：别家插座值被一个模块的多个文件直接引时只经登记的窗口（规则和登记表在 module-socket-windows.ts 开头）。
// 测试、脚本和装配（server/、src/、tests/）不算使用方。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { all } from './module-refs.js';
import { isUserFile, socketWindowViolations, type SocketWindow, type Source } from './module-socket-windows.js';

test('插座值收口：别家插座值被一个模块的多个文件直接引时只经登记的窗口，登记表没有过期的', () => {
  const sources = all.filter(isUserFile).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  assert.deepEqual(socketWindowViolations(sources), []);
});

/** 从 from 引别家出口的一行 */
const importOf = (from: string, socket: string, provider: string, kw = '') => {
  const depth = from.split('/').length - 2;
  return 'import ' + kw + '{ ' + socket + " } from '" + '../'.repeat(depth) + provider + '/' + (from.includes('/web/') ? 'web' : 'server') +
    "/index.js';\n";
};
const src = (file: string, text: string): Source => ({ file, text });
const count = (sources: Source[], windows: SocketWindow[] = []) => socketWindowViolations(sources, windows).length;

// 财务取数窗口的样例
const finance = 'modules/finance/server/sample.ts';
const factsWindow: SocketWindow = { module: 'modules/finance', socket: 'financeFacts', window: 'modules/finance/server/base/facts-window.ts' };
const narrowWindow = src(factsWindow.window, importOf(factsWindow.window, 'financeFacts as socket', 'finance-facts') +
  "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\n");
const fromWindow = src(finance, "import { financeFacts } from './base/facts-window.js';\nfinanceFacts.stock.kinds();\n");

test('回归：没登记窗口的——第三个文件直接引报；把插座值整个交出去（转出、存名、放进对象、传参）就报，只点成员不报', () => {
  const admin = (n: number) => Array.from({ length: n }, (_, i) => {
    const file = 'modules/admin/server/sample-' + i + '.ts';
    return src(file, importOf(file, 'salesForAdmin', 'sales') + 'salesForAdmin.recordAdapters;\n');
  });
  assert.equal(count(admin(2)), 0);
  assert.equal(count(admin(3)), 1);
  const pass = 'modules/admin/server/sales-pass.ts';
  const head = importOf(pass, 'salesForAdmin', 'sales');
  for (const text of [
    "export { salesForAdmin } from '../../sales/server/index.js';\n",
    importOf(pass, 'salesForAdmin as x', 'sales') + 'export const salesForAdmin = x;\n',
    head + 'export { salesForAdmin };\n',
    head + "export const narrowed: Pick<typeof salesForAdmin, 'recordAdapters'> = salesForAdmin;\n",
    head + 'export const all = { ...salesForAdmin };\n',
    head + 'export const all = { salesForAdmin };\n',
    head + 'use(salesForAdmin);\n',
  ]) assert.equal(count([src(pass, text)]), 1, text);
  assert.equal(count([src(pass, head + 'const { recordAdapters } = salesForAdmin;\ntype S = typeof salesForAdmin;\n')]), 0);
});

test('回归：登记了窗口的——别的文件直接引（值、类型、换名、动态引入）都报，从窗口取不报；窗口原样交出、多交没人用的成员报', () => {
  for (const text of [importOf(finance, 'financeFacts', 'finance-facts'), importOf(finance, 'financeFacts', 'finance-facts', 'type '),
    importOf(finance, 'financeFacts as f', 'finance-facts'), "const load = () => import('../../finance-facts/server/index.js');\n"])
    assert.equal(count([src(finance, text), narrowWindow, fromWindow], [factsWindow]), 1, text);
  assert.equal(count([narrowWindow, fromWindow], [factsWindow]), 0);
  const head = importOf(factsWindow.window, 'financeFacts as socket', 'finance-facts');
  for (const text of [head + 'export const financeFacts = socket;\n', head + 'export const financeFacts: typeof socket = socket;\n',
    head + 'export { socket as financeFacts };\n', "export { financeFacts } from '../../../finance-facts/server/index.js';\n"])
    assert.equal(count([src(factsWindow.window, text), fromWindow], [factsWindow]), 1, text);
  const extra = src(factsWindow.window, head + "export const financeFacts: Pick<typeof socket, 'stock' | 'purchases'> = socket;\n");
  assert.match(socketWindowViolations([extra, fromWindow], [factsWindow]).join(), /交出的 financeFacts\.purchases 本模块别处没人用/);
});

test('回归：看似收窄实际全交的报——Pick 的键写 keyof、藏在类型别名里，类型字面量写索引签名、往里的 Pick 不收窄', () => {
  const head = importOf(factsWindow.window, 'financeFacts as socket', 'finance-facts');
  for (const type of ['Pick<typeof socket, keyof typeof socket>', 'Pick<typeof socket, K>', '{ [k: string]: any }',
    "{ stock: Pick<(typeof socket)['stock'], keyof (typeof socket)['stock']> }", "Pick<typeof socket, 'stock'> & { [k: string]: any }"]) {
    const text = head + "type K = 'stock';\nexport const financeFacts: " + type + ' = socket;\n';
    assert.match(socketWindowViolations([src(factsWindow.window, text), fromWindow], [factsWindow]).join(), /要收窄/, type);
  }
  const nested = head + "export const financeFacts: { stock: Pick<(typeof socket)['stock'], 'kinds'> } = socket;\n";
  assert.deepEqual(socketWindowViolations([src(factsWindow.window, nested), fromWindow], [factsWindow]), []);
});

test('回归：“窗口不许多交”按从窗口引进来的名字点的成员对，别处同名的变量、注释、别的窗口的同名成员不算', () => {
  const head = importOf(factsWindow.window, 'financeFacts as socket', 'finance-facts');
  const win = src(factsWindow.window, head + "export const financeFacts: Pick<typeof socket, 'orders' | 'stock'> = socket;\n");
  const user = src(finance, "import { financeFacts } from './base/facts-window.js';\nfinanceFacts.orders.between(); const stock = 1; // stock\n" +
    "import { other } from './other-window.js';\nother.stock;\n");
  assert.match(socketWindowViolations([win, user], [factsWindow]).join(), /交出的 financeFacts\.stock 本模块别处没人用/);
  const renamed = src(finance, "import { financeFacts as f } from './base/facts-window.js';\nf.orders.between(); const { stock } = f;\n");
  assert.deepEqual(socketWindowViolations([win, renamed], [factsWindow]), []);
});

test('回归：没登记的文件拿插座值的成员当导出（export const { a } = x、export const a = x.a）也报', () => {
  const pass = 'modules/admin/server/sales-pass.ts';
  const head = importOf(pass, 'salesForAdmin', 'sales');
  for (const text of ['export const { recordAdapters } = salesForAdmin;\n', 'export const recordAdapters = salesForAdmin.recordAdapters;\n'])
    assert.equal(count([src(pass, head + text)]), 1, text);
  assert.equal(count([src(pass, head + 'export const read = () => salesForAdmin.recordAdapters;\nconst { recordAdapters } = salesForAdmin;\n')]), 0);
});

test('回归：例外文件只许点登记的成员链——换名、解构、下标、点别的成员、整个交出都报', () => {
  const hooks = 'modules/flow/server/operations-hooks.ts';
  const stock: SocketWindow = { module: 'modules/flow', socket: 'operationsForFlow', window: 'modules/flow/server/documents/stock-window.ts',
    also: [{ file: hooks, members: ['registerFlow'], why: '登记' }] };
  const win = src(stock.window, importOf(stock.window, 'operationsForFlow', 'operations') + 'export const reads = (s) => operationsForFlow.stock(s);\n');
  const reader = src('modules/flow/server/rules/sample.ts', "import { reads } from '../documents/stock-window.js';\nreads(store);\n");
  const head = importOf(hooks, 'operationsForFlow', 'operations');
  const run = (text: string) => count([win, reader, src(hooks, text)], [stock]);
  assert.equal(run(head + 'operationsForFlow.registerFlow({});'), 0);
  assert.equal(run(importOf(hooks, 'operationsForFlow as s', 'operations') + 's.registerFlow({});'), 0);
  for (const text of [
    head + 'operationsForFlow.registerFlow({}); operationsForFlow.stock(s);',
    importOf(hooks, 'operationsForFlow as s', 'operations') + 's.registerFlow({}); s.stock(store);',
    head + 'operationsForFlow.registerFlow({}); const { stock } = operationsForFlow;',
    head + "operationsForFlow.registerFlow({}); operationsForFlow['stock'](s);",
    head + 'operationsForFlow.registerFlow({}); const keep = operationsForFlow;',
  ]) assert.equal(run(text), 1, text);
  // 成员链：登记到 prompts.register 的，点 prompts 下别的成员报
  const ai: SocketWindow = { module: 'modules/import', socket: 'aiForImport', window: 'modules/import/server/ai-window.ts',
    also: [{ file: 'modules/import/schema/prompt-locations.ts', members: ['prompts.register'], why: '登记' }] };
  const aiWin = src(ai.window, importOf(ai.window, 'aiForImport as socket', 'ai') + "export const aiForImport: Pick<typeof socket, 'provider'> = socket;\n");
  const aiUser = src('modules/import/server/sample.ts', "import { aiForImport } from './ai-window.js';\naiForImport.provider;\n");
  const locations = (body: string) => src(ai.also?.[0].file ?? '', importOf(ai.also?.[0].file ?? '', 'aiForImport', 'ai') + body);
  assert.equal(count([aiWin, aiUser, locations('aiForImport.prompts.register(1);')], [ai]), 0);
  assert.equal(count([aiWin, aiUser, locations('aiForImport.prompts.register(1); aiForImport.prompts.list();')], [ai]), 1);
});

test('回归：登记表会过期——窗口、例外文件不在了或不再引，登记的例外成员已不点，都报', () => {
  const hooks = 'modules/flow/server/sales-hooks.ts';
  const reg: SocketWindow = { module: 'modules/flow', socket: 'salesRegistry', window: 'modules/flow/schema/sales-registry-window.ts',
    also: [{ file: hooks, members: ['registerFlow', 'siteOwners'], why: '登记' }] };
  const win = src(reg.window, importOf(reg.window, 'salesRegistry as socket', 'sales') +
    "export const salesRegistry: Pick<typeof socket, 'siteOwners'> = socket;\n");
  const user = src('modules/flow/schema/refs.ts', "import { salesRegistry } from './sales-registry-window.js';\nsalesRegistry.siteOwners(db, []);\n");
  const hooksHead = importOf(hooks, 'salesRegistry', 'sales');
  assert.match(socketWindowViolations([win, user], [reg]).join(), /例外 .*sales-hooks\.ts 不在了/);
  assert.match(socketWindowViolations([win, user, src(hooks, '')], [reg]).join(), /已不直接引 salesRegistry/);
  assert.match(socketWindowViolations([win, user, src(hooks, hooksHead + 'salesRegistry.registerFlow({});')], [reg]).join(),
    /已不点 salesRegistry\.siteOwners/);
  assert.match(socketWindowViolations([user, src(hooks, hooksHead + 'salesRegistry.registerFlow({}); salesRegistry.siteOwners();')], [reg]).join(),
    /窗口 .* 不在了/);
  assert.match(socketWindowViolations([src(reg.window, ''), user], [reg]).join(), /没引 salesRegistry/);
});

test('回归：前端同样管（JSX 里点组件算点成员）；不归这条管的不报——类型名、共用层、插座文件、基础、本模块自己', () => {
  const web = (n: number, body = '') => Array.from({ length: n }, (_, i) => {
    const file = 'modules/import/web/Sample' + i + '.tsx';
    return src(file, importOf(file, 'salesParts', 'sales') + body);
  });
  assert.equal(count(web(3, 'export const A = () => <salesParts.TaxModeSelect />;\n')), 1);
  assert.equal(count(web(2, 'export const A = () => <salesParts.TaxModeSelect />;\n')), 0);
  const many = (dir: string, text: string) => Array.from({ length: 3 }, (_, i) => src(dir + 'sample-' + i + '.ts', text));
  for (const sources of [
    many('modules/import/server/', "import type { AiSettings } from '../../ai/server/index.js';\n"),
    many('modules/import/server/', "import { salesInput } from '../../sales/shared/index.js';\n"),
    many('modules/finance-facts/server/sockets/', "import type { flowForFinanceFacts } from '../../../flow/server/index.js';\n"),
    many('modules/import/server/', "import { toolKit } from '../../core/server/index.js';\n"),
    many('modules/sales/server/', "import { salesForImport } from './index.js';\n"),
  ]) assert.equal(count(sources), 0, sources[0].text);
});
