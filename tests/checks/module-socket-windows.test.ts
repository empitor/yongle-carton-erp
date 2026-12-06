// 插座值收口：一个模块的服务端（server/、schema/，插座文件 sockets/ 不算）直接引别家的同一个插座值
// （别的业务模块 server/、schema/、web/ 出口里小写开头的值；类型是形状，不算）的文件最多 MAX_DIRECT 个，
// 再多就开窗口登记进 socketWindows：窗口是唯一引它的文件，按用途只交出本模块真在用的成员，别的文件从窗口取；
// 登记了的只许窗口和登记的例外文件引，例外文件只许点登记的成员（受守的写入口、登记口子）。
// 这样一个模块对别家插座用了什么，看窗口一个文件就清楚，重写提供方时要对上的东西一眼看得出。
// 测试、脚本和装配（server/、src/、tests/）不算使用方。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { all, refsOf } from './module-refs.js';

/** 不开窗口时，一个模块里直接引同一个别家插座值的服务端文件最多几个 */
const MAX_DIRECT = 2;

type SocketWindow = {
  /** 使用方模块目录 */
  module: string;
  /** 别家的插座值 */
  socket: string;
  /** 唯一引它的窗口文件 */
  window: string;
  /** 另外许直接引的文件：只许点 members 里的成员，写明为什么 */
  also?: { file: string; members: string[]; why: string }[];
};

export const socketWindows: SocketWindow[] = [
  { module: 'modules/finance', socket: 'financeFacts', window: 'modules/finance/server/base/facts-window.ts' },
  {
    module: 'modules/flow', socket: 'operationsForFlow', window: 'modules/flow/server/documents/stock-window.ts',
    also: [{
      file: 'modules/flow/server/operations-hooks.ts', members: ['registerFlow'],
      why: '启动时登记单据事实和连带（memberGuards 只许这里调 registerFlow）',
    }],
  },
  {
    module: 'modules/flow', socket: 'salesForFlow', window: 'modules/flow/server/documents/sales-window.ts',
    also: [{
      file: 'modules/flow/server/rules/order-progress.ts', members: ['setDerivedOrderStatus', 'recomputeOrderTotals'],
      why: '订单状态写回和合计重算只由订单进度直接调（memberGuards）',
    }],
  },
  {
    module: 'modules/flow', socket: 'salesRegistry', window: 'modules/flow/schema/sales-registry-window.ts',
    also: [{ file: 'modules/flow/server/sales-hooks.ts', members: ['registerFlow'], why: '登记口子要直接调（module-registries 按调用找登记方）' }],
  },
  { module: 'modules/import', socket: 'salesForImport', window: 'modules/import/server/sales-window.ts' },
  {
    module: 'modules/import', socket: 'aiForImport', window: 'modules/import/server/ai-window.ts',
    also: [{ file: 'modules/import/schema/prompt-locations.ts', members: ['prompts'], why: '登记提示词的口子要直接调（module-registries）' }],
  },
  { module: 'modules/import', socket: 'flowForImport', window: 'modules/import/server/flow-window.ts' },
  { module: 'modules/operations', socket: 'salesForOperations', window: 'modules/operations/server/ledger/sales-window.ts' },
  { module: 'modules/assistant', socket: 'adminForAssistant', window: 'modules/assistant/server/admin-window.ts' },
  {
    module: 'modules/assistant', socket: 'aiForAssistant', window: 'modules/assistant/server/ai-window.ts',
    also: [{ file: 'modules/assistant/schema/prompt-locations.ts', members: ['prompts'], why: '登记提示词的口子要直接调（module-registries）' }],
  },
  ...['flowForAssistant', 'importForAssistant', 'inboxForAssistant', 'operationsForAssistant', 'overviewForAssistant', 'salesForAssistant']
    .map((socket) => ({ module: 'modules/assistant', socket, window: 'modules/assistant/server/modules-window.ts' })),
  { module: 'modules/finance-facts', socket: 'operationsForFinanceFacts', window: 'modules/finance-facts/server/operations-window.ts' },
  { module: 'modules/finance-facts', socket: 'flowForFinanceFacts', window: 'modules/finance-facts/server/flow-window.ts' },
  { module: 'modules/overview', socket: 'salesForOverview', window: 'modules/overview/server/sales-window.ts' },
  { module: 'modules/overview', socket: 'operationsForOverview', window: 'modules/overview/server/operations-window.ts' },
  { module: 'modules/overview', socket: 'flowForOverview', window: 'modules/overview/server/flow-window.ts' },
  {
    module: 'modules/documents', socket: 'operationsForDocuments', window: 'modules/documents/server/operations-window.ts',
    also: [{
      file: 'modules/documents/server/deletion.ts', members: ['registerBatchExports'],
      why: '启动时登记订货单来源导出（memberGuards 只许这里调 registerBatchExports）',
    }],
  },
  { module: 'modules/documents', socket: 'flowForDocuments', window: 'modules/documents/server/flow-window.ts' },
  { module: 'modules/admin', socket: 'lifecycleForAdmin', window: 'modules/admin/server/lifecycle-window.ts' },
  { module: 'modules/admin', socket: 'flowForAdmin', window: 'modules/admin/server/flow-window.ts' },
];

const moduleDir = (f: string) => /^modules\/[^/]+/.exec(f)?.[0];
/** 算使用方的服务端文件：模块的 server/、schema/，插座文件除外（插座文件只写类型，要拿别家插座的形状拼自己的） */
const isUserFile = (f: string) => /^modules\/[^/]+\/(?:server|schema)\//.test(f) && !/\/sockets\//.test(f);
/** 别家业务模块的服务端、建表、前端出口（基础是全站标准，不算插座；shared/ 是插座区，不在这条） */
const isOtherSocketSide = (from: string, target: string) => {
  const m = /^(modules\/([^/]+))\/(?:server|schema|web)\//.exec(target);
  return !!m && m[2] !== 'core' && m[1] !== moduleDir(from);
};

type Source = { file: string; text: string };

/** 模块目录 + 插座值 → 直接引它的文件和内容；看不出引了哪些名字的引用记进 out */
function directUsers(sources: Source[], out: string[]) {
  const users = new Map<string, Map<string, string>>();
  for (const { file, text } of sources.filter((s) => isUserFile(s.file))) {
    for (const r of refsOf(file, text)) {
      if (!r.target || !isOtherSocketSide(file, r.target)) continue;
      if (!r.names) {
        out.push(file + ':' + r.line + ' 引 ' + r.target + ' 看不出引了哪些名字：改成 import { 名字 } from，插座值经窗口取');
        continue;
      }
      for (const n of r.names.filter((x) => /^[a-z]/.test(x))) {
        const key = moduleDir(file) + ' ' + n;
        const files = users.get(key) ?? new Map<string, string>();
        users.set(key, files.set(file, text));
      }
    }
  }
  return users;
}

/** 登记了窗口的插座值：窗口以外直接引它的文件 */
function besideWindow(win: SocketWindow, files: Map<string, string>) {
  const out: string[] = [];
  for (const [file, text] of files) {
    if (file === win.window) continue;
    const also = win.also?.find((a) => a.file === file);
    if (!also) {
      out.push(file + ' 直接引 ' + win.socket + '：' + win.module + ' 只经窗口 ' + win.window + ' 用它，从窗口取');
      continue;
    }
    const body = text.replace(/^import [^;]*;/gm, '');
    const bad = new RegExp('\\b' + win.socket + '\\b(?!\\s*\\.\\s*(?:' + also.members.join('|') + ')\\b)').test(body);
    if (bad) out.push(file + ' 只许点 ' + win.socket + '.' + also.members.join('、.') + '（' + also.why + '），别的成员从窗口 ' + win.window + ' 取');
  }
  return out;
}

/** 一组服务端文件（路径、内容）里插座值没收口的地方 */
export function socketWindowViolations(sources: Source[], windows: readonly SocketWindow[] = socketWindows) {
  const out: string[] = [];
  const users = directUsers(sources, out);
  for (const [key, files] of users) {
    const [mod, socket] = key.split(' ');
    const win = windows.find((w) => w.module === mod && w.socket === socket);
    if (win) out.push(...besideWindow(win, files));
    else if (files.size > MAX_DIRECT)
      out.push(mod + ' 有 ' + files.size + ' 个服务端文件直接引 ' + socket + '（' + [...files.keys()].join('、') + '）：超过 ' + MAX_DIRECT +
        ' 个就开窗口，只由窗口引它、按用途交出在用的成员，别的文件从窗口取，窗口登记进 tests/checks/module-socket-windows.test.ts 的 socketWindows');
  }
  for (const w of windows) {
    const files = users.get(w.module + ' ' + w.socket);
    if (!sources.some((s) => s.file === w.window)) continue;
    if (!files?.has(w.window)) out.push('登记的窗口 ' + w.window + ' 没引 ' + w.socket + '：改正或删掉 socketWindows 里这条');
  }
  return out;
}

test('插座值收口：别家插座值被一个模块的多个服务端文件直接引时只经登记的窗口', () => {
  const sources = all.filter(isUserFile).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  assert.deepEqual(socketWindowViolations(sources), []);
  for (const w of socketWindows) {
    assert.equal(moduleDir(w.window), w.module, w.window + ' 要在使用方 ' + w.module + ' 里');
    assert.ok(sources.some((s) => s.file === w.window), '登记的窗口不在了：' + w.window);
  }
});

test('回归：原来会漏的——同一插座值被多个文件直接引、绕过窗口、例外文件点别的成员、窗口没引都报', () => {
  const importOf = (from: string, socket: string, provider: string, kw = '') => {
    const depth = from.split('/').length - 2;
    return 'import ' + kw + '{ ' + socket + " } from '" + '../'.repeat(depth) + provider + "/server/index.js';\n";
  };
  // 没登记的插座值：两个文件不报，三个报
  const admin = (n: number) => Array.from({ length: n }, (_, i) => {
    const file = 'modules/admin/server/sample-' + i + '.ts';
    return { file, text: importOf(file, 'salesForAdmin', 'sales') };
  });
  assert.deepEqual(socketWindowViolations(admin(2), []), []);
  assert.equal(socketWindowViolations(admin(3), []).length, 1);
  // 登记了窗口的：别的文件直接引（值、类型、动态引入）都报，从窗口取不报
  const finance = 'modules/finance/server/sample.ts';
  const window = { module: 'modules/finance', socket: 'financeFacts', window: 'modules/finance/server/base/facts-window.ts' };
  const windowText = importOf(window.window, 'financeFacts', 'finance-facts');
  for (const text of [importOf(finance, 'financeFacts', 'finance-facts'), importOf(finance, 'financeFacts', 'finance-facts', 'type '),
    "const load = () => import('../../finance-facts/server/index.js');\n"])
    assert.equal(socketWindowViolations([{ file: finance, text }, { file: window.window, text: windowText }], [window]).length, 1, text);
  assert.deepEqual(socketWindowViolations([{ file: finance, text: "import { financeFacts } from './base/facts-window.js';\n" },
    { file: window.window, text: windowText }], [window]), []);
  // 窗口登记了却没引：报
  assert.match(socketWindowViolations([{ file: window.window, text: '' }], [window]).join(), /没引 financeFacts/);
  // 例外文件只许点登记的成员
  const hooks = 'modules/flow/server/operations-hooks.ts';
  const stock = { module: 'modules/flow', socket: 'operationsForFlow', window: 'modules/flow/server/documents/stock-window.ts',
    also: [{ file: hooks, members: ['registerFlow'], why: '登记' }] };
  const stockText = { file: stock.window, text: importOf(stock.window, 'operationsForFlow', 'operations') };
  const hooksHead = importOf(hooks, 'operationsForFlow', 'operations');
  assert.deepEqual(socketWindowViolations([stockText, { file: hooks, text: hooksHead + 'operationsForFlow.registerFlow({});' }], [stock]), []);
  assert.equal(socketWindowViolations([stockText, { file: hooks, text: hooksHead + 'operationsForFlow.registerFlow({}); operationsForFlow.stock(s);' }],
    [stock]).length, 1);
  assert.equal(socketWindowViolations([stockText, { file: hooks, text: hooksHead + 'const keep = operationsForFlow;' }], [stock]).length, 1);
});

test('回归：不归这条管的不报——类型名、共用层、插座文件、前端、基础、本模块自己', () => {
  const many = (dir: string, text: (file: string) => string) => Array.from({ length: 3 }, (_, i) => {
    const file = dir + 'sample-' + i + '.ts';
    return { file, text: text(file) };
  });
  const cases = [
    many('modules/import/server/', () => "import type { AiSettings } from '../../ai/server/index.js';\n"),
    many('modules/import/server/', () => "import { salesInput } from '../../sales/shared/index.js';\n"),
    many('modules/finance-facts/server/sockets/', () => "import type { flowForFinanceFacts } from '../../../flow/server/index.js';\n"),
    many('modules/overview/web/', () => "import { salesWebForOverview } from '../../sales/web/index.js';\n"),
    many('modules/import/server/', () => "import { toolKit } from '../../core/server/index.js';\n"),
    many('modules/sales/server/', () => "import { salesForImport } from './index.js';\n"),
  ];
  for (const sources of cases) assert.deepEqual(socketWindowViolations(sources, []), [], sources[0].text);
});
