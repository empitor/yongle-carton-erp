// 生成 docs/生成/接口表.md：前后端之间的全部地址（接口总表），照 tests/checks/api-tables.ts 从服务端 route<表>() 用到的表按类型展开。
// 只读源码建类型程序，不加载 server/ 的代码。输出是确定的：模块照终态模块表的先后，表按名字、地址按字符编码、方法按 GET、POST、PUT、PATCH、DELETE 排。
import { comparablePath, serverTableEntries, type TableEntry } from '../../tests/checks/api-tables.js';
import { finalModuleOf, finalModules } from '../../tests/checks/module-map.js';
import { code, docHeader, table } from './markdown.js';

export const API_DOC = 'docs/生成/接口表.md';

const HEADER = docHeader(
  '接口表',
  '写前端、重写一个模块，要知道后端有哪些地址、各收什么回什么；加地址、改地址之前看',
  '从服务端 `route<表>()` 用到的每张接口表按类型展开（判定在 `tests/checks/api-tables.ts`）。改了接口表就跑 `npm run docs:gen`；' +
    '`tests/checks/docs-generated.test.ts` 核对这份是不是最新。',
);

const RULES = [
  '- 前后端只经接口表连：服务端挂的每个地址都经 `route()` 注册、在某张表里，表里的键服务端都挂了（`tests/checks/api-tables.test.ts`）。' +
    '表的写法见 `modules/core/shared/api-table.ts`，服务端注册见 `modules/core/server/http/route.ts`，前端发请求见 `modules/core/web/call.ts`。',
  '- 地址前面都带 `/api`；`:id` 这样的段是路径参数；键里带 `?` 的是同一个地址按查询参数分出来的另一种回答，服务端只注册一次。',
  '- 种类：JSON 是 JSON 来回；回文件的回答是文件（`ApiFile`，前端 `href` 拼链接、`open` 拿原始响应）；' +
    '上传的正文是文件的原始字节（要带的请求头写在正文后面），回答照样是 JSON；事件流边办边推，回答是最后 `result` 事件的内容，中间的事件写在回答后面。',
  '- 类型照表里写的抄（按种类映射出来的一批键照映射的那一段抄，那一段用到映射变量的按类型写出来）；' +
    '`z.input<typeof x>` 是服务端校验规则 `x` 的输入，服务端照它先校验。',
  '',
];

const KIND = { json: 'JSON', file: '回文件', upload: '上传', events: '事件流' } as const;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const NONE = '—';
const moduleOf = (e: TableEntry) => finalModuleOf(e.declaredIn)?.name ?? '没落进终态模块：' + e.declaredIn;
const byAddress = (a: TableEntry, b: TableEntry) =>
  comparablePath(a.key.slice(a.method.length + 1)).localeCompare(comparablePath(b.key.slice(b.method.length + 1))) ||
  a.key.localeCompare(b.key) ||
  METHODS.indexOf(a.method) - METHODS.indexOf(b.method);

function row(e: TableEntry) {
  const body = e.body && code(e.body) + (e.headers ? '；请求头 ' + code(e.headers) : '');
  const response = code(e.response) + (e.events ? '；事件 ' + code(e.events) : '');
  return [code(e.key), KIND[e.kind], e.query ? code(e.query) : NONE, body || NONE, response];
}

function tableSection(entries: TableEntry[]) {
  const { table: name, declaredIn } = entries[0];
  return [
    `### ${code(name)}（${code(declaredIn)}）`,
    '',
    ...table(['地址', '种类', '查询参数', '正文', '回答'], [...entries].sort(byAddress).map(row)),
  ];
}

/** 接口表文档的全文 */
export function apiDoc() {
  const entries = serverTableEntries();
  const tables = [...new Set(entries.map((e) => e.declaredIn + ' ' + e.table))].sort().map((id) =>
    entries.filter((e) => e.declaredIn + ' ' + e.table === id),
  );
  const names = [...finalModules.map((m) => m.name), ...new Set(entries.map(moduleOf))].filter(
    (name, i, all) => all.indexOf(name) === i && entries.some((e) => moduleOf(e) === name),
  );
  const tablesOf = (name: string) => tables.filter((t) => moduleOf(t[0]) === name);
  const lines = [
    ...HEADER,
    ...RULES,
    '## 各模块的接口表',
    '',
    ...table(
      ['模块', '接口表', '地址数'],
      names.map((name) => [name, tablesOf(name).map((t) => code(t[0].table)).join('、'), String(tablesOf(name).flat().length)]),
    ),
    ...names.flatMap((name) => ['## ' + name, '', ...tablesOf(name).flatMap(tableSection)]),
  ];
  return lines.join('\n').trimEnd() + '\n';
}
