/**
 * 一件事一条链路（AGENTS.md）的自动检查之一：业务动作登记（tests/checks/feature-actions.ts）对服务端的写地址和助手的写入命令。
 * - 服务端每个写地址（POST、PUT、PATCH、DELETE，装一遍应用取出来的）正好属于一条动作（写地址或预览地址）；登记了却没有路由的也拦。
 * - 同一种记录上同一个动作只许一条：再长出第二个“登记到货”地址就失败。一时合不了的登记在 knownDuplicates，写明原因。
 * - 会写库的助手命令都挂在动作上，实现命令的文件里出现这条动作登记的服务函数名（界面和助手走同一个服务）。
 *   命令名、服务名只认代码里写的，注释里提到的不算；命令经由别的文件办的登记在 toolVia（一个服务可以分在几个文件，在哪个的代码里都算）。
 * 前端只许一个文件发同一个写地址见 feature-links-senders.test.ts。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
// 独立运行本文件时先加载全站页面登记（feature-capabilities.ts 顶层会调 pageHref）
import '../../modules/accounts/shared/index.js';
import '../../modules/ai/shared/index.js';
import "../../shared/business-pages/index.js";
import '../../modules/finance/shared/index.js';
import '../../modules/import/shared/index.js';
import '../../modules/inbox/shared/index.js';
import '../../modules/system/shared/index.js';
import { uiActions, type UiAction } from './feature-actions.js';
import { uiCapabilities } from './feature-capabilities.js';
import { toolCatalog } from '../../modules/assistant/server/tool-catalog.js';
import { AssistantToolRegistry } from '../../modules/assistant/server/tool-registry.js';
import { Store } from '../../modules/core/server/index.js';
import { WORKFLOW_WRITES } from '../../modules/assistant/server/chat/workflow-cards.js';
import { WORKFLOW_DIRECT } from '../../modules/assistant/server/chat/workflow-direct.js';
import { serverRouteList } from './server-routes.js';
import { isWriteMethod, routeKey } from './route-key.js';

/** 同一种记录同一个动作有两条、一时合不了的：哪条记录、哪个动作、在哪、为什么还没合。合掉了要删，不然测试提醒 */
const knownDuplicates: { record: string; verb: string; where: string; why: string }[] = [];

/**
 * 写了命令名的文件里没有直接调登记的服务、而是调另一个文件里的函数：命令文件的代码里出现 via，files 里至少一个文件的代码里出现服务函数名。
 * 只给“一次办几条、逐条调同一个服务”的包装、“命令表、实现分在两个文件”和“按记录种类交给各模块的适配办”用，写明原因。
 */
type Via = { tool: string; via: string; files: string[]; why: string };
const toolVia: Via[] = [
  {
    tool: 'chat.delete',
    via: 'deleteThreads',
    files: ['modules/assistant/server/conversation.ts'],
    why: '助手一次删几个会话（可带上当前会话），逐个调和页面“删除会话”同一个 removeThread',
  },
  {
    tool: 'order_import.from_inbox',
    via: 'fromInbox',
    files: ['modules/import/server/assistant/order-intake.ts'],
    why: '命令表在识别导入的 assistant/order-tools.ts，实现 fromInbox 在 order-intake.ts，经助手给的收件箱调和页面“转订单”同一个 InboxService.toImport',
  },
  {
    tool: 'order_import.start',
    via: 'start',
    files: ['modules/import/server/assistant/order-prepare.ts'],
    why: '命令表在识别导入的 assistant/order-tools.ts，start（order-intake.ts）→ recognize（order-prepare.ts）调和页面“重新识别”同一个 ImportManager.analyze',
  },
  {
    tool: 'order_import.retry',
    via: 'recognize',
    files: ['modules/import/server/assistant/order-prepare.ts'],
    why: '同上：retry 在 order-edits.ts 调 recognize，再调 ImportManager.analyze',
  },
  {
    tool: 'records.propose_save',
    via: 'recordAdapters',
    files: ['modules/sales/server/admin-records.ts', 'modules/operations/server/admin-records.ts', 'modules/flow/server/admin-records.ts'],
    why: '命令在数据管理的 assistant/records-save.ts，按记录模块调各家记录适配（recordAdapters）的 save、status：客户产品订单的适配调 saveBusinessRecord、changeOrderStatus，采购库存的调 saveSupplier、savePurchase、saveItem、changePurchaseStatus，单据流转的调 FlowService.save，和页面同一个服务',
  },
  {
    tool: 'records.propose_lifecycle',
    via: 'archiveRecords',
    files: ['modules/admin/server/record-adapters.ts', 'modules/flow/server/admin-records.ts'],
    why: '命令在数据管理的 assistant/records-lifecycle.ts，归档、恢复调数据管理命令同一个 archiveRecords（data-management-service.ts），它按记录适配的 archive 办：档案、订单、采购单、库存品是数据管理 record-adapters.ts 接上的 changeLifecycle，单据是单据流转适配的 archiveFlowDocuments',
  },
  {
    tool: 'records.propose_batch_lifecycle',
    via: 'archiveRecords',
    files: ['modules/admin/server/record-adapters.ts', 'modules/flow/server/admin-records.ts'],
    why: '同上：批量是每条一份 records.propose_lifecycle 的方案',
  },
];

const methodName = (service: string) => service.split('.').at(-1) ?? service;
const word = (name: string) => new RegExp('(^|[^\\w$])' + name.replace(/\$/g, '\\$') + '(?![\\w$])');
const segs = (path: string) => path.split('/').filter(Boolean);
/** 登记里的 :kind 代表路由里写死的几种段（三种提示词），:id 只对路由的变量段 */
const covers = (pattern: string, key: string) => {
  const [pm, pp] = pattern.split(' '),
    [km, kp] = key.split(' ');
  const a = segs(pp),
    b = segs(kp);
  return pm === km && a.length === b.length && a.every((s, i) => s === b[i] || (s === ':kind' && !b[i].startsWith(':')));
};
const addresses = (a: UiAction) => [...(a.api ? [a.api] : []), ...(a.previews ?? [])];
const label = (a: UiAction) => a.record + '·' + a.verb;

const routes = serverRouteList();
const routeKeys = new Set(routes.map(routeKey));
const writeKeys = [...new Set(routes.filter((r) => isWriteMethod(r.method)).map(routeKey))];

test('业务动作登记：字段写全，能力表里有这一项，命令在工具目录里，写地址写法统一', () => {
  const capabilityIds = new Set<string>(uiCapabilities.map((c) => c.id));
  const tools = new Set(toolCatalog.map((t) => t.name));
  const bad: string[] = [];
  for (const a of uiActions) {
    if (!capabilityIds.has(a.capability)) bad.push(label(a) + '：能力表里没有 ' + a.capability);
    if (!a.record || !a.verb || !a.service) bad.push(label(a) + '：记录、动作、服务要写全');
    if (a.api !== null && !/^(POST|PUT|PATCH|DELETE) \/\S*$/.test(a.api)) bad.push(label(a) + '：写地址写成“方法 /地址”：' + a.api);
    if (a.api === null && !(a.note && a.tools?.length)) bad.push(label(a) + '：没有写地址的只能是助手独有的事，要写命令和原因');
    for (const p of a.previews ?? []) if (!/^(GET|POST) \/\S*$/.test(p)) bad.push(label(a) + '：预览地址写成“方法 /地址”：' + p);
    for (const t of a.tools ?? []) if (!tools.has(t)) bad.push(label(a) + '：工具目录里没有命令 ' + t);
  }
  assert.deepEqual(bad, []);
});

test('写地址都登记、不重复：服务端每个写地址正好属于一条动作，登记的地址都有路由', () => {
  const bad: string[] = [];
  for (const key of writeKeys) {
    const exact = uiActions.filter((a) => addresses(a).includes(key));
    const owners = exact.length ? exact : uiActions.filter((a) => addresses(a).some((p) => covers(p, key)));
    if (owners.length !== 1)
      bad.push(key + (owners.length ? ' 属于 ' + owners.length + ' 条动作：' + owners.map(label).join('、') : ' 没有登记在哪条动作上'));
  }
  for (const a of uiActions)
    for (const p of addresses(a))
      if (![...routeKeys].some((k) => k === p || covers(p, k))) bad.push(label(a) + ' 登记的 ' + p + ' 服务端没有这个路由');
  assert.deepEqual(bad, []);
});

test('认路由认得接口表的写法：route() 注册的写地址照样要登记在动作上，注册文件算调 route() 的文件', () => {
  const records = routes.filter((r) => r.file === 'modules/sales/server/records-router.ts').map(routeKey);
  for (const key of ['GET /customers', 'PUT /customers/:id', 'POST /orders/:id/cancel'])
    assert.ok(records.includes(key), 'records-router.ts 用 route() 注册的 ' + key + ' 没认出来');
  const lifecycle = routes.filter((r) => r.file === 'modules/lifecycle/server/lifecycle-router.ts').map(routeKey);
  assert.ok(lifecycle.includes('POST /stock_items/batch'), 'lifecycle-router.ts 用 route() 循环注册的 POST /stock_items/batch 没认出来');
  assert.ok(writeKeys.includes('PUT /customers/:id'), '“写地址都登记”那条查的写地址里要有 route() 注册的');
  assert.deepEqual(routes.filter((r) => r.file === 'modules/core/server/http/route.ts'), [], '注册文件不能算成 route() 自己');
});

test('同一种记录上同一个动作只有一条（已知两套的除外，合掉了要删登记）', () => {
  const seen = new Map<string, number>();
  for (const a of uiActions) seen.set(label(a), (seen.get(label(a)) ?? 0) + 1);
  const known = new Set(knownDuplicates.map((d) => d.record + '·' + d.verb));
  assert.deepEqual([...seen].filter(([k, n]) => n > 1 && !known.has(k)).map(([k, n]) => k + ' 有 ' + n + ' 条'), []);
  assert.deepEqual([...known].filter((k) => (seen.get(k) ?? 0) < 2), [], '已知两套已经合掉了，删掉登记');
});

/**
 * 实现一个命令的文件：各模块 server/ 下写了 '命令名' 的文件（助手自己的工具在助手里，
 * 业务模块交给助手的工具在各自模块里，经插座 <模块>ForAssistant）；助手的工具目录、分组、命令目录、注册表这几张名单不算
 */
const listFiles = new Set(['tool-catalog.ts', 'plugins.ts', 'command-directory.ts', 'tool-registry.ts']);
const serverFiles = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? serverFiles(dir + '/' + e.name) : /\.ts$/.test(e.name) && !listFiles.has(e.name) ? [dir + '/' + e.name] : [],
  );
type Source = readonly [file: string, text: string];
const sources: Source[] = readdirSync('modules')
  .flatMap((m) => (existsSync('modules/' + m + '/server') ? serverFiles('modules/' + m + '/server') : []))
  .map((f) => [f, readFileSync(f, 'utf8')] as const);

/** 去掉注释的代码（同一份文字只算一次）：命令名、服务名只认代码里写的 */
const codeCache = new Map<string, string>();
const printer = ts.createPrinter({ removeComments: true });
function codeOf([file, text]: Source) {
  const key = file + '\0' + text;
  const hit = codeCache.get(key);
  if (hit !== undefined) return hit;
  const code = printer.printFile(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS));
  codeCache.set(key, code);
  return code;
}
/** 实现一个命令的文件：代码里写了 '命令名' 的（注释里提到的不算） */
const implementingIn = (list: readonly Source[], tool: string) =>
  list.filter((s) => s[1].includes(tool) && ["'" + tool + "'", '"' + tool + '"'].some((q) => codeOf(s).includes(q)));

/**
 * 一条动作上的一个命令对不上登记的服务时的说法，对得上是 undefined：实现命令的文件的代码里要有服务函数名；
 * 登记了经由的，实现的代码里要有 via，经由的几个文件里至少一个的代码里有服务函数名。read 按路径读经由的文件
 */
function serviceMismatch(a: UiAction, tool: string, list: readonly Source[], via: Via | undefined, read: (file: string) => string) {
  const files = implementingIn(list, tool),
    name = methodName(a.service);
  if (!files.length) return tool + '：各模块 server/ 下找不到实现它的文件';
  if (!via)
    return files.some((s) => word(name).test(codeOf(s)))
      ? undefined
      : label(a) + '：' + tool + ' 的实现（' + files.map(([f]) => f).join('、') + '）的代码里没有 ' + a.service;
  if (!files.some((s) => word(via.via).test(codeOf(s)))) return tool + '：实现的代码里没有登记的 ' + via.via;
  return via.files.some((f) => word(name).test(codeOf([f, read(f)])))
    ? undefined
    : tool + '：' + via.files.join('、') + ' 的代码里都没有 ' + name;
}

test('助手和界面同一个服务：会写库的助手命令都挂在动作上，命令的实现里调的是这条动作登记的服务', () => {
  const registry = new AssistantToolRegistry(new Store(':memory:'));
  const kinds = new Map(registry.view().tools.map((t) => [t.name, t.kind]));
  registry.close();
  // 会写库的：业务类（都出卡片）、登记成写入的流程类、直接执行但会改东西的流程类（记忆、识别结果）
  const writes = new Set(
    toolCatalog
      .map((t) => t.name)
      .filter((n) => kinds.get(n) === 'business' || Object.hasOwn(WORKFLOW_WRITES, n) || !!WORKFLOW_DIRECT[n]?.does),
  );
  const bad: string[] = [];
  const attached = new Set(uiActions.flatMap((a) => a.tools ?? []));
  for (const t of writes) if (!attached.has(t)) bad.push(t + ' 会写库，没挂在任何一条动作上');
  for (const a of uiActions)
    for (const t of a.tools ?? []) {
      if (!writes.has(t)) bad.push(label(a) + '：' + t + ' 不写库，不挂在动作上');
      const problem = serviceMismatch(a, t, sources, toolVia.find((v) => v.tool === t), (f) => readFileSync(f, 'utf8'));
      if (problem) bad.push(problem);
    }
  for (const v of toolVia) {
    if (!uiActions.some((a) => a.tools?.includes(v.tool))) bad.push('经由登记的 ' + v.tool + ' 已经不挂在动作上，删掉');
    for (const f of v.files) if (!existsSync(f)) bad.push('经由登记的 ' + v.tool + ' 写的 ' + f + ' 不在了');
  }
  assert.deepEqual(bad, []);
});

test('样例：命令名、服务名只认代码，注释里写的不算；经由的服务分在几个文件，在哪个的代码里都算', () => {
  const action = (service: string): UiAction => ({ capability: 'records', record: '虚构记录', verb: '保存', labels: [], api: null, service, tools: ['demo.save'] });
  const command = "const tool = { name: 'demo.save' }; export const run = () => adapters.save();";
  const files: Record<string, string> = {
    'a.ts': '// saveDemo 只在注释里\nexport const a = () => saveOther();',
    'b.ts': 'export const b = () => saveDemo();',
  };
  const read = (f: string) => files[f] ?? '';
  // 命令名只在注释里：不算实现它的文件
  assert.match(serviceMismatch(action('saveDemo'), 'demo.save', [['x.ts', "// 'demo.save' 的说明\nsaveDemo();"]], undefined, read) ?? '', /找不到实现它的文件/);
  // 服务名只在注释里：不算调了
  assert.match(serviceMismatch(action('saveDemo'), 'demo.save', [['x.ts', command + ' // saveDemo']], undefined, read) ?? '', /代码里没有 saveDemo/);
  assert.equal(serviceMismatch(action('saveDemo'), 'demo.save', [['x.ts', command + ' saveDemo();']], undefined, read), undefined);
  // 经由：实现里要有 via，服务在经由的哪个文件的代码里都算，都只在注释里不算
  const via = (list: string[]): Via => ({ tool: 'demo.save', via: 'adapters', files: list, why: '样例' });
  assert.equal(serviceMismatch(action('saveDemo'), 'demo.save', [['x.ts', command]], via(['a.ts', 'b.ts']), read), undefined);
  assert.match(serviceMismatch(action('saveDemo'), 'demo.save', [['x.ts', command]], via(['a.ts']), read) ?? '', /a\.ts 的代码里都没有 saveDemo/);
  assert.match(
    serviceMismatch(action('saveDemo'), 'demo.save', [['x.ts', "const tool = { name: 'demo.save' }; // adapters"]], via(['b.ts']), read) ?? '',
    /实现的代码里没有登记的 adapters/,
  );
});

/** 文件所在的模块目录（modules/flow/server/rules/x.ts → server/flow，含子目录）；直接在 server/ 下的就是 server 本层 */
const moduleDir = (file: string) => {
  const parts = file.split('/');
  return parts.slice(0, Math.min(parts[0] === 'modules' ? 3 : 1, parts.length - 1)).join('/');
};

test('登记的服务函数真有：注册写地址的文件或它所在的模块目录里写着这个名字', () => {
  const files = new Map(routes.map((r) => [routeKey(r), r.file]));
  const dirText = new Map<string, string>();
  const textOf = (dir: string) =>
    dirText.get(dir) ??
    dirText
      .set(dir, readdirSync(dir, { recursive: dir.includes('/'), encoding: 'utf8' }).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(dir + '/' + f, 'utf8')).join('\n'))
      .get(dir) ??
    '';
  const bad: string[] = [];
  for (const a of uiActions) {
    if (!a.api) continue;
    const key = [...files.keys()].find((k) => k === a.api || covers(a.api ?? '', k));
    const file = key ? files.get(key) : undefined;
    if (!file) continue; // 没有路由的上一条测试报
    const name = methodName(a.service);
    if (!word(name).test(readFileSync(file, 'utf8')) && !word(name).test(textOf(moduleDir(file))))
      bad.push(label(a) + '：' + file + ' 和它的目录里都没有 ' + a.service);
  }
  assert.deepEqual(bad, []);
});

test('订货单导出走单据导出，改状态由订货单服务完成', () => {
  const action = uiActions.find((entry) => entry.api === 'POST /documents');
  assert.ok(action);
  assert.ok(action.labels?.includes('导出订货单'));
  const service = readFileSync('modules/documents/server/export-delivery.ts', 'utf8');
  assert.match(service, /\.completeExport\(/);
});

test('订货单的补建、改排程和登记到货动作使用采购库存服务', () => {
  for (const [api, service] of [
    ['POST /order-batches/for-purchase/:id', 'ensureBatchFor'],
    ['PUT /order-batches/:id/schedule', 'saveBatchSchedule'],
    ['POST /order-batches/:id/receive', 'registerArrival'],
  ]) {
    assert.deepEqual(uiActions.filter((action) => action.api === api).map((action) => action.service), ['OperationsService.' + service]);
  }
});
