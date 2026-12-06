// 插座值收口：别家插座值只经登记的窗口或例外引（规则、放行名单和登记表在 module-socket-windows.ts 开头）。
// 测试、脚本和装配（server/、src/、tests/）不算使用方。下面的样例：一组文件、登记表、该报还是合规。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { all } from './module-refs.js';
import { isUserFile, type Source } from './module-socket-windows-judge.js';
import { socketWindowViolations, type SocketWindow } from './module-socket-windows.js';

test('插座值收口：别家插座值只经登记的窗口或例外引，窗口只交收窄、有人用的成员，登记表没有过期的', () => {
  const sources = all.filter(isUserFile).map((file) => ({ file, text: readFileSync(file, 'utf8') }));
  assert.deepEqual(socketWindowViolations(sources), []);
});

type Sample = { id: string; expect: '报' | '合规'; sources: Source[]; windows?: SocketWindow[]; why?: RegExp };
const src = (file: string, text: string): Source => ({ file, text });
/** 从 from 引别家出口的一行 */
const importOf = (from: string, names: string, provider: string) =>
  'import { ' + names + " } from '" + '../'.repeat(from.split('/').length - 2) + provider + '/' + (from.includes('/web/') ? 'web' : 'server') + "/index.js';\n";
const judge = (s: Sample) => socketWindowViolations(s.sources, s.windows ?? []);
const check = (samples: Sample[]) => {
  for (const s of samples) {
    const found = judge(s);
    assert.equal(found.length > 0 ? '报' : '合规', s.expect, s.id + '\n' + found.join('\n'));
    if (s.why) assert.match(found.join('\n'), s.why, s.id);
  }
};

// ---------- 没登记的直接引：modules/admin 引 salesForAdmin，怎么用都报 ----------
// u-ok-*、l-*、u-27：只点成员、函数里用、加载时取成员（l-1～l-6，原来当合规的 6 条）、typeof，没登记一样报——别家插座值一律经窗口或例外
const pass = 'modules/admin/server/sales-pass.ts';
const head = importOf(pass, 'salesForAdmin', 'sales');
const directRows: [id: string, body: string, importLine?: string][] = [
  ['u-ok-1 函数里点成员调用', 'export const read = (s) => salesForAdmin.records(s).list();\n'],
  ['u-ok-2 typeof 取形状', 'export type S = typeof salesForAdmin;\nexport type R = ReturnType<typeof salesForAdmin.records>;\n'],
  ['u-ok-3 顶层直接调用（登记）', 'salesForAdmin.registerFlow({ a: 1 });\n'],
  ['u-ok-4 函数里存成局部常量', 'export const read = () => { const adapters = salesForAdmin.recordAdapters({}); return adapters.list(); };\n'],
  ['l-1 加载时存成顶层常量（不导出）', 'const adapters = salesForAdmin.recordAdapters({});\nexport const read = () => adapters.list();\n'],
  ['u-ok-5 包成函数交出成员', 'export const read = () => salesForAdmin.recordAdapters;\n'],
  ['u-ok-6 函数里解构', 'export function read() { const { recordAdapters, records: r } = salesForAdmin; return [recordAdapters, r]; }\n'],
  ['l-2 加载时解构（不导出）', 'const { recordAdapters } = salesForAdmin;\nexport const read = () => recordAdapters.list();\n'],
  ['u-ok-7 注释和字符串里的假象', "// export const all = salesForAdmin;\nconst say = 'export { salesForAdmin }';\nexport const read = () => say + salesForAdmin.records(1);\n"],
  ['u-ok-8 函数里模板字面量里点成员', 'export const read = (db) => db.all(`select ${salesForAdmin.tables.orders}`);\n'],
  ['u-ok-10 类的方法里用', 'export class Reader { read() { return salesForAdmin.records(1); } }\n'],
  ['u-ok-11 对象里的函数属性', 'export const tool = { name: "t", run: (a) => salesForAdmin.records(a) };\n'],
  ['l-3 加载时拼进顶层的模板', 'const sql = `select ${salesForAdmin.tables.orders}`;\nexport const read = (db) => db.all(sql);\n'],
  ['l-4 加载时展开进顶层的表', 'const all = [...salesForAdmin.tools];\nexport const names = () => all.map((t) => t.name);\n'],
  ['l-5 顶层登记语句的实参里再取成员', 'salesForAdmin.registerFlow({ adapters: salesForAdmin.recordAdapters });\n'],
  ['l-6 顶层的 if 里用', 'if (salesForAdmin.tools.length > 9) throw new Error("x");\n'],
  ['u-ok-9 函数里当参数传成员', 'export const read = (rows) => rows.map(salesForAdmin.describe);\n'],
  ['u-1 转出 export … from', '', "export { salesForAdmin } from '../../sales/server/index.js';\n"],
  ['u-2 换名引入再导出', 'export const salesForAdmin = x;\n', importOf(pass, 'salesForAdmin as x', 'sales')],
  ['u-3 引入后本地转出', 'export { salesForAdmin };\n'],
  ['u-4 展开进对象', 'export const all = { ...salesForAdmin };\n'],
  ['u-5 当参数传', 'use(salesForAdmin);\n'],
  ['u-6 包成函数交出整个值', 'export const get = () => salesForAdmin;\n'],
  ['u-7 下标取', 'export const get = (k) => salesForAdmin[k];\n'],
  ['u-8 解构带 ...rest', 'const { records, ...rest } = salesForAdmin;\nexport const all = () => [records, rest];\n'],
  ['u-9 默认导出', 'export default salesForAdmin;\n'],
  ['u-10 放进数组', 'export const all = () => [salesForAdmin];\n'],
  ['u-11 as 套一层再下标', 'const s = salesForAdmin as unknown as Record<string, unknown>;\nexport const get = (k) => s[k];\n'],
  ['u-12 参数默认值', 'export function f(s = salesForAdmin) { return s; }\n'],
  ['u-13 条件表达式', 'export const pick = (a) => (a ? salesForAdmin : null);\n'],
  ['u-14 类的属性', 'export class Box { all = salesForAdmin; }\n'],
  ['u-15 Object.assign / 挂到全局', 'Object.assign(globalThis, { s: salesForAdmin });\n'],
  ['u-16 非空断言再点', 'export const read = () => salesForAdmin!.records(1);\n'],
  ['u-17 整模块引入', 'export const read = () => sales.salesForAdmin.records(1);\n', "import * as sales from '../../sales/server/index.js';\n"],
  ['u-18 动态引入', "export const read = async () => (await import('../../sales/server/index.js')).salesForAdmin;\n", ''],
  ['u-19 require', "const sales = require('../../sales/server/index.js');\nexport const read = () => sales.salesForAdmin;\n", ''],
  ["u-20 类型里 import('…')", "export type S = typeof import('../../sales/server/index.js').salesForAdmin;\n", ''],
  ['u-21 路径前面加 ./', 'export { salesForAdmin };\n', "import { salesForAdmin } from './../../sales/server/index.js';\n"],
  ['u-22 路径从 modules 绕', 'export { salesForAdmin };\n', "import { salesForAdmin } from '../../../modules/sales/server/index.js';\n"],
  ['u-23 路径里写转义', 'export { salesForAdmin };\n', "import { salesForAdmin } from '../../sales/\\u0073erver/index.js';\n"],
  ['u-24 路径不写 index.js（目录）', 'export { salesForAdmin };\n', "import { salesForAdmin } from '../../sales/server';\n"],
  ['u-25 默认引入', 'export const all = sales;\n', "import sales from '../../sales/server/index.js';\n"],
  ['u-26 export *', '', "export * from '../../sales/server/index.js';\n"],
  ['u-27 泛型参数里藏整个值的类型', 'export const cache = new Map<string, typeof salesForAdmin>();\n'],
  ['m-1 解构当导出', 'export const { recordAdapters } = salesForAdmin;\n'],
  ['m-2 成员当导出', 'export const recordAdapters = salesForAdmin.recordAdapters;\n'],
  ['m-3 成员套括号当导出', 'export const recordAdapters = (salesForAdmin.recordAdapters);\n'],
  ['m-4 成员放进导出的对象', 'export const kit = { adapters: salesForAdmin.recordAdapters };\n'],
  ['m-5 先存常量再 export { }', 'const r = salesForAdmin.recordAdapters;\nexport { r };\n'],
  ['m-6 先存常量再当导出的初始值', 'const r = salesForAdmin.recordAdapters;\nexport const adapters = r;\n'],
  ['m-7 别名套两层再默认导出', 'const r = salesForAdmin.recordAdapters;\nconst s = r;\nexport default s;\n'],
  ['m-8 成员默认导出', 'export default salesForAdmin.recordAdapters;\n'],
  ['m-9 放进数组再解构导出', 'export const [adapters] = [salesForAdmin.recordAdapters];\n'],
  ['m-10 as 再导出', 'export const adapters = salesForAdmin.recordAdapters as unknown;\n'],
  ['m-11 立即调用的函数', 'export const adapters = (() => salesForAdmin.recordAdapters)();\n'],
  ['m-12 塞进导出的数组', 'export const bag: unknown[] = [];\nbag.push(salesForAdmin.recordAdapters);\n'],
  ['m-13 挂到导出的对象上', 'export const holder: Record<string, unknown> = {};\nholder.a = salesForAdmin.recordAdapters;\n'],
  ['m-14 let 后赋值再导出', 'let r;\nr = salesForAdmin.recordAdapters;\nexport { r };\n'],
  ['m-15 bind 出来当导出', 'export const adapters = salesForAdmin.recordAdapters.bind(salesForAdmin);\n'],
  ['m-16 回调里取（加载时就跑）', 'export const adapters = [1].map(() => salesForAdmin.recordAdapters)[0];\n'],
  ['m-17 类的静态属性', 'export class Box { static adapters = salesForAdmin.recordAdapters; }\n'],
  ['m-18 给别家插座值的成员赋值', 'export const patch = (f) => { salesForAdmin.recordAdapters = f; };\n'],
  ['m-19 加载时调用的结果当导出', 'export const adapters = salesForAdmin.recordAdapters({});\n'],
  ['m-20 顶层常量调用结果再导出', 'const built = salesForAdmin.recordAdapters({});\nexport const adapters = built;\n'],
  ['m-21 数组成员拷一份导出', 'export const tools = salesForAdmin.tools.slice();\n'],
  ['g-2 数组里的函数在加载时被调用', 'export const adapters = [() => salesForAdmin.recordAdapters][0]();\n'],
  ['g-1 本文件的函数在加载时被调用', 'const get = () => salesForAdmin.recordAdapters;\nexport const adapters = get();\n'],
];
const direct = directRows.map(([id, body, importLine]): Sample => ({ id, expect: '报', sources: [src(pass, (importLine ?? head) + body)] }));
// 个数：直接引的文件再少也报
const many = (n: number) => Array.from({ length: n }, (_, i) => {
  const file = 'modules/admin/server/sample-' + i + '.ts';
  return src(file, importOf(file, 'salesForAdmin', 'sales') + 'export const f = () => salesForAdmin.records(1);\n');
});
direct.push(
  { id: 'n-1 两个文件直接引', expect: '报', sources: many(2) },
  { id: 'n-2 三个文件直接引', expect: '报', sources: many(3) },
  { id: 'n-3 第三个文件只引类型（typeof）', expect: '报', sources: [...many(2), src('modules/admin/server/t.ts', "import type { salesForAdmin } from '../../sales/server/index.js';\nexport type S = typeof salesForAdmin;\n")] },
  { id: 'n-4 第三个文件藏在嵌套的 sockets/ 目录', expect: '报', sources: [...many(2), src('modules/admin/server/extra/sockets/relay.ts', "import { salesForAdmin } from '../../../../sales/server/index.js';\nexport const f = () => salesForAdmin.records(1);\n")] },
);

test('回归：没登记的别家插座值直接引都报——只点成员、函数里用、加载时取成员、typeof、只有一两个文件，以及转出、换名、下标、各种引入写法', () => {
  assert.equal(direct.length, 71);
  check(direct);
  assert.match(judge(direct[0]).join(), /直接引 salesForAdmin：别家插座值只经登记的窗口或例外引/);
});

// ---------- 登记了窗口的：财务取数 ----------
const fw = { module: 'modules/finance', socket: 'financeFacts', window: 'modules/finance/server/base/facts-window.ts' };
const fhead = importOf(fw.window, 'financeFacts as socket', 'finance-facts');
const user = (body: string, imp = "import { financeFacts } from './base/facts-window.js';\n") => src('modules/finance/server/sample.ts', imp + body);
const stockUser = user('export const kinds = () => financeFacts.stock.kinds();\n');
const fromWin = (name: string, body: string) => [user(body, 'import { ' + name + " } from './base/facts-window.js';\n")];
const unused = /本模块别处没人用/;
const windowRows: [id: string, expect: Sample['expect'], body: string, users?: Source[], headLine?: string, why?: RegExp][] = [
  ['w-ok-1 Pick 字面量键', '合规', "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\n"],
  ['w-ok-2 往里再 Pick', '合规', "export const financeFacts: { stock: Pick<(typeof socket)['stock'], 'kinds'> } = socket;\n"],
  ['w-ok-3 解构后重拼', '合规', 'const { stock } = socket;\nexport const financeFacts = { stock };\n'],
  ['w-ok-4 解构交出', '合规', 'export const { stock } = socket;\n', fromWin('stock', 'export const kinds = () => stock.kinds();\n')],
  ['w-ok-5 包成函数交出', '合规', 'export const stockKinds = (db: unknown) => socket.stock(db);\n', fromWin('stockKinds', 'export const kinds = () => stockKinds(1);\n')],
  ['w-ok-6 类型别名', '合规', "type Facts = typeof socket;\nexport type Kinds = ReturnType<Facts['stock']['kinds']>;\nexport const financeFacts: { stock: Pick<Facts['stock'], 'kinds'> } = socket;\n"],
  ['w-1 原样交出', '报', 'export const financeFacts = socket;\n'],
  ['w-2 标成 typeof 原样交出', '报', 'export const financeFacts: typeof socket = socket;\n'],
  ['w-3 export { as }', '报', 'export { socket as financeFacts };\n'],
  ['w-4 Pick 的键写 keyof', '报', 'export const financeFacts: Pick<typeof socket, keyof typeof socket> = socket;\n'],
  ['w-5 Pick 的键藏在别名里', '报', "type K = 'stock' | 'orders';\nexport const financeFacts: Pick<typeof socket, K> = socket;\n"],
  ['w-6 索引签名', '报', 'export const financeFacts: { [k: string]: any } = socket;\n'],
  ['w-7 交叉里夹索引签名', '报', "export const financeFacts: Pick<typeof socket, 'stock'> & { [k: string]: any } = socket;\n"],
  ['w-8 本地另起一个 Pick', '报', "type Pick<T, K> = T;\nexport const financeFacts: Pick<typeof socket, 'stock'> = socket;\n"],
  ['w-9 整个类型藏在别名里', '报', "type Narrow = Pick<typeof socket, 'stock'> & typeof socket;\nexport const financeFacts: Narrow = socket;\n"],
  ['w-10 交叉里夹 typeof', '报', "export const financeFacts: Pick<typeof socket, 'stock'> & typeof socket = socket;\n"],
  ['w-11 映射类型', '报', 'export const financeFacts: { [K in keyof typeof socket]: (typeof socket)[K] } = socket;\n'],
  ['w-12 Omit never', '报', 'export const financeFacts: Omit<typeof socket, never> = socket;\n'],
  ['w-13 条件类型', '报', 'export const financeFacts: typeof socket extends infer T ? T : never = socket;\n'],
  ['w-14 模板字面量类型当键', '报', 'export const financeFacts: Pick<typeof socket, `${string}`> = socket;\n'],
  ['w-15 泛型别名', '报', 'type Keep<T> = T;\nexport const financeFacts: Keep<typeof socket> = socket;\n'],
  ['w-16 as 断言成收窄类型', '报', "export const financeFacts = socket as Pick<typeof socket, 'stock'>;\n"],
  ['w-17 satisfies', '报', "export const financeFacts = socket satisfies Pick<typeof socket, 'stock'>;\n"],
  ['w-18 重拼时夹展开', '报', 'const { stock } = socket;\nexport const financeFacts = { stock, ...socket };\n'],
  ['w-19 重拼时夹整个值', '报', 'const { stock } = socket;\nexport const financeFacts = { stock, all: socket };\n'],
  ['w-20 解构带 ...rest 再交出', '报', 'export const { stock, ...rest } = socket;\n', fromWin('stock, rest', 'export const kinds = () => [stock.kinds(), rest];\n')],
  ['w-21 函数交出整个值', '报', 'export const all = () => socket;\n', fromWin('all', 'export const kinds = () => all().stock.kinds();\n')],
  ['w-22 函数按下标取', '报', 'export const get = (k: string) => socket[k];\n', fromWin('get', "export const kinds = () => get('stock');\n")],
  ['w-23 窗口里另存整个值', '报', "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\nexport const cache = new Map([['all', socket]]);\n"],
  ['w-24 默认导出', '报', "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\nexport default socket;\n"],
  ['w-25 窗口里的 export … from', '报', "export { financeFacts } from '../../../finance-facts/server/index.js';\n", [stockUser], ''],
  ['w-26 多交没人用的成员', '报', "export const financeFacts: Pick<typeof socket, 'stock' | 'purchases'> = socket;\n", [stockUser], fhead, unused],
  ['w-27 多交：同名变量、注释不算用', '报', "export const financeFacts: Pick<typeof socket, 'stock' | 'purchases'> = socket;\n",
    [user('const purchases = 1; // financeFacts.purchases\nexport const kinds = () => financeFacts.stock.kinds() + purchases;\n')], fhead, unused],
  ['w-28 多交：整个传走看不出用了哪些', '报', "export const financeFacts: Pick<typeof socket, 'stock' | 'purchases'> = socket;\n", [user('export const kinds = () => use(financeFacts);\n')]],
  ['w-29 多交：只有 typeof 整个', '报', "export const financeFacts: Pick<typeof socket, 'stock' | 'purchases'> = socket;\n",
    [stockUser, src('modules/finance/server/types.ts', "import type { financeFacts } from './base/facts-window.js';\nexport type F = typeof financeFacts;\n")], fhead, unused],
  ['w-30 多交：别的文件把窗口值再转一手', '报', "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\n",
    [src('modules/finance/server/relay.ts', "export { financeFacts } from './base/facts-window.js';\n"),
      src('modules/finance/server/sample.ts', "import { financeFacts } from './relay.js';\nexport const kinds = () => financeFacts.stock.kinds();\n")]],
  ['w-31 多交：整模块引入窗口', '报', "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\n",
    [user('export const kinds = () => w.financeFacts.stock.kinds();\n', "import * as w from './base/facts-window.js';\n")]],
  ['w-32 换名后解构算用到', '合规', "export const financeFacts: Pick<typeof socket, 'stock' | 'orders'> = socket;\n",
    [user('const { stock } = f;\nexport const kinds = () => stock.kinds() + f.orders.between();\n', "import { financeFacts as f } from './base/facts-window.js';\n")]],
  ['w-33 窗口里夹别的逻辑', '报', "import { helper } from './helper.js';\nexport const financeFacts: Pick<typeof socket, 'stock'> = socket;\nexport const kinds = () => helper(socket.stock.kinds());\n"],
];
const windowSamples = windowRows.map(([id, expect, body, users, headLine, why]): Sample =>
  ({ id, expect, sources: [src(fw.window, (headLine ?? fhead) + body), ...(users ?? [stockUser])], windows: [fw], why }));
// 登记了窗口，别的文件直接引
const other = 'modules/finance/server/x.ts';
const narrowWindow = src(fw.window, fhead + "export const financeFacts: Pick<typeof socket, 'stock'> = socket;\n");
const otherRows: [id: string, text: string][] = [
  ['d-1 值', importOf(other, 'financeFacts', 'finance-facts') + 'export const k = () => financeFacts.stock.kinds();\n'],
  ['d-2 只引类型', "import type { financeFacts } from '../../finance-facts/server/index.js';\nexport type F = typeof financeFacts;\n"],
  ['d-3 换名', importOf(other, 'financeFacts as f', 'finance-facts') + 'export const k = () => f.stock.kinds();\n'],
  ['d-4 动态引入', "export const load = () => import('../../finance-facts/server/index.js');\n"],
  ["d-5 类型里 import('…')", "export type F = typeof import('../../finance-facts/server/index.js').financeFacts;\n"],
  ['d-6 路径前面加 ./', "import { financeFacts } from './../../finance-facts/server/index.js';\nexport const k = () => financeFacts.stock.kinds();\n"],
];
windowSamples.push(...otherRows.map(([id, text]): Sample => ({ id, expect: '报', sources: [narrowWindow, stockUser, src(other, text)], windows: [fw] })));

test('回归：窗口只认六种写法、收窄只认 Pick 字面量键和类型字面量；交出的要有人用；登记了窗口别的文件直接引都报', () => {
  assert.equal(windowSamples.length, 45);
  check(windowSamples);
});

// ---------- 例外文件和登记过期 ----------
const hooks = 'modules/flow/server/operations-hooks.ts';
const sw = { module: 'modules/flow', socket: 'operationsForFlow', window: 'modules/flow/server/documents/stock-window.ts', also: [{ file: hooks, members: ['registerFlow'], why: '登记' }] };
const swin = src(sw.window, importOf(sw.window, 'operationsForFlow', 'operations') + 'export const reads = (s: unknown) => operationsForFlow.stock(s);\n');
const reader = src('modules/flow/server/rules/sample.ts', "import { reads } from '../documents/stock-window.js';\nexport const r = () => reads(1);\n");
const hhead = importOf(hooks, 'operationsForFlow', 'operations');
const registers = src(hooks, hhead + 'operationsForFlow.registerFlow({});\n');
const alsoRows: [id: string, expect: Sample['expect'], body: string, importLine?: string][] = [
  ['x-ok-1 直接调登记的成员', '合规', 'operationsForFlow.registerFlow({});\n'],
  ['x-ok-2 换名引入后直接调', '合规', 's.registerFlow({});\n', importOf(hooks, 'operationsForFlow as s', 'operations')],
  ['x-1 点别的成员', '报', 'operationsForFlow.registerFlow({}); operationsForFlow.stock(1);\n'],
  ['x-2 解构', '报', 'operationsForFlow.registerFlow({}); const { stock } = operationsForFlow;\n'],
  ['x-3 下标', '报', "operationsForFlow.registerFlow({}); operationsForFlow['stock'](1);\n"],
  ['x-4 整个存起来', '报', 'operationsForFlow.registerFlow({}); const keep = operationsForFlow;\n'],
  ['x-5 登记的成员存成别的名字', '报', 'operationsForFlow.registerFlow({});\nconst reg = operationsForFlow.registerFlow;\nexport { reg };\n'],
  ['x-6 登记的成员放进对象导出', '报', 'operationsForFlow.registerFlow({});\nexport const kit = { reg: operationsForFlow.registerFlow };\n'],
  ['x-7 登记的成员当参数传', '报', 'operationsForFlow.registerFlow({});\nuse(operationsForFlow.registerFlow);\n'],
  ['x-8 .bind / .call', '报', 'operationsForFlow.registerFlow({});\nexport const reg = operationsForFlow.registerFlow.bind(null);\n'],
  ['x-9 套括号当导出', '报', 'operationsForFlow.registerFlow({});\nexport const reg = (operationsForFlow.registerFlow);\n'],
  ['x-10 typeof 整个', '报', 'operationsForFlow.registerFlow({});\nexport type All = typeof operationsForFlow;\n'],
  ['x-11 已不调登记的成员', '报', 'export const nothing = 1;\n'],
];
const alsoSamples = alsoRows.map(([id, expect, body, h]): Sample => ({ id, expect, sources: [swin, reader, src(hooks, (h ?? hhead) + body)], windows: [sw] }));
alsoSamples.push(
  { id: 's-1 例外文件不在了', expect: '报', sources: [swin, reader], windows: [sw], why: /例外 .*operations-hooks\.ts 不在了/ },
  { id: 's-2 窗口不在了', expect: '报', sources: [reader, registers], windows: [sw], why: /窗口 .*stock-window\.ts 不在了/ },
  { id: 's-3 窗口已不引', expect: '报', sources: [src(sw.window, 'export const reads = 1;\n'), reader, registers], windows: [sw], why: /没引 operationsForFlow/ },
);

test('回归：例外文件只许直接调登记的成员、把它插进模板字符串（换名可以），别的用法都报；登记的窗口、例外不在了或不再引都报', () => {
  assert.equal(alsoSamples.length, 16);
  check(alsoSamples);
  // 成员链：登记到 prompts.register 的，点 prompts 下别的成员报；只有例外、没有窗口的登记也认
  const file = 'modules/import/schema/prompt-locations.ts';
  const ai = { module: 'modules/import', socket: 'aiForImport', also: [{ file, members: ['prompts.register'], why: '登记' }] };
  const locations = (body: string) => [src(file, importOf(file, 'aiForImport', 'ai') + body)];
  check([
    { id: '成员链直接调', expect: '合规', sources: locations('aiForImport.prompts.register(1);'), windows: [ai] },
    { id: '成员链点别的', expect: '报', sources: locations('aiForImport.prompts.register(1); aiForImport.prompts.list();'), windows: [ai] },
    { id: '成员链已不调', expect: '报', sources: locations('aiForImport.prompts.list;'), windows: [ai], why: /已不用 aiForImport\.prompts\.register/ },
  ]);
  // 建表引用（interpolate）：登记的成员直接插进不带标签的模板字符串认得；带标签、调用、存成值、套括号、插没登记的成员都报
  const refs = 'modules/flow/schema/refs.ts';
  const schema: SocketWindow = { module: 'modules/flow', socket: 'salesSchemaReferences', also: [{ file: refs, members: ['customer'], why: '外键', interpolate: true }] };
  const table = (body: string) => [src(refs, "import { salesSchemaReferences } from '../../sales/schema/index.js';\n" + body)];
  check([
    { id: '插进模板字符串', expect: '合规', sources: table('export const t = `REFERENCES ${salesSchemaReferences.customer}`;\n'), windows: [schema] },
    { id: '插没登记的成员', expect: '报', sources: table('export const t = `${salesSchemaReferences.customer} ${salesSchemaReferences.product}`;\n'), windows: [schema] },
    { id: '存成值', expect: '报', sources: table('export const t = `${salesSchemaReferences.customer}`;\nexport const c = salesSchemaReferences.customer;\n'), windows: [schema] },
    { id: '套括号', expect: '报', sources: table('export const t = `${(salesSchemaReferences.customer)}`;\n'), windows: [schema] },
    { id: '带标签的模板', expect: '报', sources: table('const take = (_s: unknown, f: unknown) => f;\nexport const t = take`${salesSchemaReferences.customer}`;\n'), windows: [schema] },
    { id: '建表引用当函数调', expect: '报', sources: table('export const t = `${salesSchemaReferences.customer}`;\nsalesSchemaReferences.customer();\n'), windows: [schema] },
  ]);
  // 登记口子的例外（不带 interpolate）：插进模板字符串不认，也不算还在用；带标签的模板、new 都报
  check([
    { id: 'V2 带标签的模板交出登记的函数', expect: '报', sources: [swin, reader, src(hooks, hhead + 'operationsForFlow.registerFlow({});\nconst take = (_s: unknown, f: unknown) => f;\nexport const reg = take`${operationsForFlow.registerFlow}`;\n')], windows: [sw] },
    { id: 'V9 登记口子只插进模板字符串', expect: '报', sources: [swin, reader, src(hooks, hhead + 'export const s = `${operationsForFlow.registerFlow}`;\n')], windows: [sw], why: /已不用 operationsForFlow\.registerFlow/ },
    { id: 'V5 new 登记的成员', expect: '报', sources: [swin, reader, src(hooks, hhead + 'export const r = new operationsForFlow.registerFlow({});\n')], windows: [sw] },
  ]);
});

test('回归：前端同样管（JSX 里点组件算用）；不归这条管的不报——类型名、共用层、插座文件、基础、本模块自己', () => {
  const web = 'modules/import/web/Sample.tsx';
  check([{ id: '前端直接引', expect: '报', sources: [src(web, importOf(web, 'salesParts', 'sales') + 'export const A = () => <salesParts.TaxModeSelect />;\n')] }]);
  const quiet: [id: string, dir: string, text: string][] = [
    ['类型名', 'modules/import/server/', "import type { AiSettings } from '../../ai/server/index.js';\n"],
    ['共用层', 'modules/import/server/', "import { salesInput } from '../../sales/shared/index.js';\n"],
    ['插座文件', 'modules/finance-facts/server/sockets/', "import type { flowForFinanceFacts } from '../../../flow/server/index.js';\n"],
    ['基础', 'modules/import/server/', "import { toolKit } from '../../core/server/index.js';\n"],
    ['本模块自己', 'modules/sales/server/', "import { salesForImport } from './index.js';\n"],
  ];
  check(quiet.map(([id, dir, text]): Sample => ({ id, expect: '合规', sources: [src(dir + 'sample.ts', text)] })));
});

// ---------- 第 1 步只认放行名单里的引入；运行时求值一律报；窗口取的成员不许是对象、函数自带的 ----------
const loaded = (id: string, text: string): Sample => ({ id, expect: '报', sources: [src(pass, text)] });
test('回归：引别家出口只认点名 import、只为副作用的 import、按需加载入口的 import()；造 require、运行时求值、算不出的加载都报', () => {
  check([
    loaded('V1 createRequire 造的 require', "import { createRequire } from 'node:module';\nconst load = createRequire(import.meta.url);\nconst s = load('../../sales/server/index.js');\nexport const all = s.salesForAdmin;\n"),
    loaded('换名的 createRequire', "import { createRequire as cr } from 'node:module';\nconst load = cr(import.meta.url);\nexport const all = load('../../sales/server/index.js').salesForAdmin;\n"),
    loaded('node:module 写成转义', "import * as m from 'node:\\u006dodule';\nexport const all = m.createRequire(import.meta.url)('../../sales/server/index.js');\n"),
    loaded('import() 加载 node:module', "export const all = async () => (await import('module')).createRequire(import.meta.url)('../../sales/server/index.js');\n"),
    loaded('getBuiltinModule', "export const all = () => process.getBuiltinModule('module');\n"),
    loaded('eval', "export const all = () => eval('1');\n"),
    loaded('换名的 eval', "const e = globalThis['eval'];\nexport const all = () => e('1');\n"),
    loaded('Function', "export const all = new Function('return 1');\n"),
    loaded('eval 写成转义', "export const all = () => ev\\u0061l('1');\n"),
    loaded('import() 目标不是字面量', "const where = process.env.X ?? '';\nexport const all = () => import(where);\n"),
    loaded('export type 以外的转出', "export { salesForAdmin as s } from '../../sales/server/index.js';\n"),
    loaded('默认引入和点名一起', "import d, { salesForAdmin } from '../../sales/server/index.js';\nexport const all = () => [d, salesForAdmin];\n"),
  ]);
  check([
    { id: '只引类型名、类型位置的 Function 不报', expect: '合规', sources: [src(pass, "import type { SalesRecord } from '../../sales/server/index.js';\nexport type F = Function | SalesRecord;\nexport const field = (args: Record<string, string>) => args['module'];\n")] },
  ]);
});

test('回归：窗口交出、取用的成员不许是对象、函数自带的（valueOf、bind……）；W4 实参里不许再用插座值', () => {
  const via = (name: string, body: string) => [user(body, 'import { ' + name + " } from './base/facts-window.js';\n")];
  check(([
    ['V3 W4 调 valueOf', '报', 'export const all = () => socket.valueOf();\n', via('all', 'export const x = () => all();\n')],
    ['V4 W4 调里再套 bind', '报', 'export const st = () => socket.stock.bind(null);\n', via('st', 'export const x = () => st()(1);\n')],
    ['W1 收窄出 valueOf', '报', "export const financeFacts: Pick<typeof socket, 'valueOf'> = socket;\n", via('financeFacts', 'export const x = () => financeFacts.valueOf();\n')],
    ['W3 解构出 constructor', '报', 'export const { constructor } = socket;\n', via('constructor', 'export const x = () => constructor;\n')],
    ['V7 W4 实参里用插座值成员', '报', 'export const st = () => socket.stock(socket.orders);\n', via('st', 'export const x = () => st();\n')],
    ['V8 Pick 的第一个参数写 any（只交出写明的键）', '合规', "export const financeFacts: Pick<any, 'stock'> = socket;\n", [stockUser]],
    ['V10 W3 从成员链解构', '合规', 'export const { kinds } = socket.stock;\n', via('kinds', 'export const x = () => kinds();\n')],
  ] as const).map(([id, expect, body, users]): Sample => ({ id, expect, sources: [src(fw.window, fhead + body), ...users], windows: [fw] })));
  check([{ id: 'V6 窗口值 as 后点成员', expect: '报', sources: [narrowWindow, user('export const x = () => financeFacts.stock.kinds();\nexport const y = () => (financeFacts as unknown as Record<string, unknown>).orders;\n')], windows: [fw] }]);
});
