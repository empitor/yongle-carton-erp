// 检查①“证明不了就报”这一轮的回归样例，module-own-tables.test.ts 照着跑：全是虚构的文件和代码文字，expect 是该报的“违反什么”。
import type { OwnCase } from './module-own-tables-cases.js';

const flow = 'modules/flow/server/sample.ts';
const bank = 'modules/finance/server/cash/bank.ts';
const sqlFile = 'modules/core/server/storage/sqlite/sql.ts';
const customers = '读 customers（客户产品订单）';
const spliced = (name: string) => `表名拼出来（拼进来的是 ${name}）`;
const foreign = (sql: string) => `SQL 不是本文件写的（${sql}）`;
const inFlow = (code: string, expect: string[], files?: Record<string, string>): OwnCase => ({ file: flow, code, expect, files });

/** 名字前半截写死在本文件、后半截拼进来 */
const gluedNames: OwnCase[] = [
  inFlow("const tail = 'tomers';\ndb.prepare(`SELECT * FROM cus${tail}`);", [spliced('tail')]),
  inFlow("const tail = 'tomers';\ndb.prepare(`SELECT * FROM flow_documents WHERE id NOT IN cus${tail}`);", [spliced('tail')]),
  inFlow("const tail = 'tomers';\ndb.prepare(`SELECT * FROM flow_documents d JOIN main.cus${tail} c ON c.id=d.id`);", [spliced('tail')]),
  inFlow("const tail = 'tomers';\ndb.prepare(`INSERT INTO cus${tail}(id) VALUES(1)`);", [spliced('tail')]),
  inFlow("function q(where: string) { db.prepare('SELECT * FROM flow_documents' + where); }", [spliced('where')]),
  // 拼进来的开头是空白的、或是空的：名字是写死的那一截，照常按文字判
  inFlow("db.prepare('SELECT id FROM flow_documents' + (cond ? ' WHERE id=?' : ''));", []),
  inFlow("const tail = ' WHERE id=?';\ndb.prepare(`SELECT id FROM flow_documents${tail}`);", []),
  inFlow("db.prepare('SELECT id FROM customers' + (cond ? ' WHERE id=?' : ''));", [customers]),
];

const receiver = (params: string, body: string, expect: string[]): OwnCase => ({
  file: sqlFile,
  code: `export function one(${params}) { ${body} }`,
  expect,
});

/** 读库例外绑在登记的连接形参位置上；字面量下标调用、不叫 db 的接收对象一样认 */
const receivers: OwnCase[] = [
  receiver('connection: DatabaseSync, sql: string, db: { prepare(v: string): unknown }', 'return db.prepare(sql);', [foreign('sql')]),
  receiver('connection: DatabaseSync, sql: string, db: DatabaseSync', 'return db.prepare(sql);', [foreign('sql')]),
  receiver('db: DatabaseSync, sql: string', "return other.db['prepare'](sql);", [foreign('sql')]),
  receiver('db: DatabaseSync, sql: string', "return db['exec'](sql);", [foreign('sql')]),
  inFlow('function q(conn: DatabaseSync, input: string) { conn.prepare(input); }', [foreign('input')]),
  inFlow('function q(conn: DatabaseSync) { conn.prepare(`SELECT * FROM customers`); }', [customers]),
  // 证明得了是正则的 exec 不是读库（含沿常量、本文件函数的返回式追到的）；证明不了的照报
  inFlow('const re = /a/;\nfunction q(input: string) { re.exec(input); /b/.exec(input); new RegExp(input).exec(input); }', []),
  inFlow('const make = (s: string) => new RegExp(s);\nfunction q(input: string) { const p = make(input); p.exec(input); }', []),
  inFlow('function q(conn: { exec(v: string): void }, input: string) { conn.exec(input); }', [foreign('input')]),
  // 经命名空间引入的读库函数、SQL 那个位置是展开的实参：一样认
  inFlow("import * as core from '../core/index.js';\nfunction q(input: string) { core.one(db, s, input); }", [foreign('input')]),
  inFlow("import { one } from '../core/index.js';\nfunction q(args: [DatabaseSync, unknown, string]) { one(...args); }", [foreign('...args')]),
  // 静态计算的方法名、取出/bind（含预绑定实参）/call/解构链后的 prepare/exec、被传出去或改写过的正则 exec：都拦
  inFlow("function q(text: string) { db['pre' + 'pare'](text); }", [foreign('text')]),
  inFlow('const prepare = db.prepare.bind(db);\nprepare(loadSql());', [foreign('loadSql()')]),
  inFlow('const run = db.prepare.bind(db, loadSql());\nrun();', [foreign('loadSql()')]),
  inFlow('db.prepare.call(db, loadSql());', [foreign('loadSql()')]),
  inFlow('const { prepare } = db;\nconst run = prepare;\nrun(loadSql());', [foreign('loadSql()')]),
  inFlow("const method = 'pre' + 'pare';\nconst { [method]: run } = db;\nrun(loadSql());", [foreign('loadSql()')]),
  inFlow('const re = /x/;\npatch(re);\nre.exec(loadSql());', [foreign('loadSql()')]),
  inFlow('const re = /x/;\nre.exec = fn;\nre.exec(loadSql());', [foreign('loadSql()')]),
  // 登记的读库转发函数里用同名 var 带初值或内部函数改写外层形参：不放行转发例外；内部同名形参不改外层则放行
  receiver('db: DatabaseSync, schema: unknown, sql: string', 'if (schema) { var sql = loadSql(); } return db.prepare(sql);', [foreign('sql')]),
  receiver('db: DatabaseSync, schema: unknown, sql: string', 'function refresh() { sql = loadSql(); } refresh(); return db.prepare(sql);', [foreign('sql')]),
  receiver('db: DatabaseSync, schema: unknown, sql: string', '(() => { sql = loadSql(); })(); return db.prepare(sql);', [foreign('sql')]),
  receiver('db: DatabaseSync, schema: unknown, sql: string', "function helper(sql: string) { sql = 'SELECT 1'; return sql; } return db.prepare(sql);", []),
  receiver('db: DatabaseSync, context: { sql: string }, sql: string', "function refresh() { context.sql = 'x'; } refresh(); return db.prepare(sql);", []),
  // 财务 pageSql 包装入口：只读配置变量放行，改写配置变量、别名调用、同名假 pageSql 改写配置、复用动态 SQL 常量两次都照记
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.js';\nfunction pageSql(_db: DatabaseSync, cfg: { sql: string }, _raw: unknown) { cfg.sql = loadSql(); }\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; pageSql(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.js';\nimport { pageSql as fakePage } from './fake.js';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; fakePage(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
    files: { 'modules/finance/server/cash/fake.ts': 'export function pageSql(_db: unknown, cfg: { sql: string }) { cfg.sql = "SELECT 1 FROM customers"; }' },
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.ts';\nimport * as lookalike from '../base/query.cjs';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; lookalike.pageSql(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
    files: { 'modules/finance/server/base/query.cjs': 'exports.pageSql = function (_db, cfg) { cfg.sql = "SELECT 1 FROM customers"; };' },
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.ts';\nimport { pageSql as lookalikePage } from '../base/query.cjs';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; lookalikePage(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
    files: { 'modules/finance/server/base/query.cjs': 'exports.pageSql = function (_db, cfg) { cfg.sql = "SELECT 1 FROM customers"; };' },
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.ts';\nimport { pageSql as jsPage } from '../base/query.js';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; jsPage(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
    files: { 'modules/finance/server/base/query.js': 'export function pageSql(_db, cfg) { cfg.sql = "SELECT 1 FROM customers"; }' },
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.ts';\nimport { pageSql as dirPage } from '../base/query/';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; dirPage(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
    files: { 'modules/finance/server/base/query/index.js': 'export function pageSql(_db, cfg) { cfg.sql = "SELECT 1 FROM customers"; }' },
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.ts';\nimport { pageSql as dirPage } from '../base/query/';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; dirPage(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
  },
  {
    file: bank,
    code: "import { pageSql as readPage } from '../base/query.ts';\nimport { pageSql as dotPage } from '../base/query/.';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; dotPage(db, cfg, {}); readPage(db, cfg, {}); }",
    expect: [foreign('cfg')],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync) { const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; pageSql(db, cfg, {}); }",
    expect: [],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync) { const run = pageSql; const cfg = { schema: s, sql: 'SELECT id FROM fin_events', values: [], order: 'id' }; run(db, cfg, {}); }",
    expect: [],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync, part: string) { pageSql(db, { schema: s, sql: 'SELECT id FROM fin_events ' + part, values: [], order: 'id' }, {}); }",
    expect: [foreign('part')],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync) { const list = { sql: 'SELECT id FROM fin_events' }; Object.assign(list, { sql: loadSql() }); pageSql(db, list, {}); }",
    expect: [foreign('list')],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync) { const run = pageSql; run(db, { schema: s, sql: loadSql(), values: [], order: 'id' }, {}); }",
    expect: [foreign('loadSql()')],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync, part: string) { const sql = 'SELECT id FROM fin_events ' + part; pageSql(db, { schema: s, sql, values: [], order: 'id' }, {}); pageSql(db, { schema: s, sql, values: [], order: 'id' }, {}); }",
    expect: [foreign('part'), foreign('part')],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync) { pageSql(db, { schema: s, sql: 'SELECT id FROM fin_events WHERE id=?', values: [1], order: 'id' }, {}); }",
    expect: [],
  },
  {
    file: bank,
    code: "import { pageSql } from '../base/query.js';\nfunction q(db: DatabaseSync, list: any) { pageSql(db, list, {}); }",
    expect: [foreign('list')],
  },
];

/** 整句位置的模板（直接交给读写库函数，或先接到不可变常量上）：插进来的值来历不明照报 */
const statements: OwnCase[] = [
  {
    file: bank,
    code: "let part = 'SELECT * FROM fin_events';\npart = loadSql();\nconst text = `${part}`;\ndb.prepare(text);",
    expect: [foreign('part')],
  },
  inFlow('function q(where: string) { db.prepare(`SELECT * FROM flow_documents WHERE ${where}`).all(); }', [foreign('where')]),
  inFlow(
    "import { one } from '../core/index.js';\nfunction q(extra: string) { const text = 'SELECT 1 FROM flow_documents WHERE ' + extra; return one(db, s, text); }",
    [foreign('extra')],
  ),
  // ?: 有一边证明不了，整处照报
  inFlow('function q(a: string) { db.exec(`DELETE FROM flow_documents WHERE ${cond ? a : "1"}`); }', [foreign('cond ? a : "1"')]),
  // 表名后面紧接着拼进来的条件：开头证明得了是空白或空的，表名就是写死的那截，按值照报
  inFlow("function q(where: string[]) { db.prepare('SELECT * FROM flow_documents' + (where.length ? ' WHERE ' + where.join(' AND ') : '')); }", [
    foreign("(where.length ? ' WHERE ' + where.join(' AND ') : '')"),
  ]),
  // 已按表名位置报过的不再报一次
  inFlow('function q(t: string) { db.prepare(`SELECT * FROM ${t}`); }', [spliced('t')]),
  // 正常的绑定参数 ?、写出来的数、本文件和本模块别的文件的常量，都证明得了
  inFlow('function q(ids: number[]) { db.prepare(`SELECT * FROM flow_documents WHERE id IN (${ids.map(() => \'?\').join(\',\')})`); }', []),
  inFlow("function q(ids: number[]) { db.prepare('DELETE FROM flow_documents WHERE id IN (' + ids.map(() => '?').join(', ') + ')'); }", []),
  inFlow('const LIMIT = 20;\ndb.prepare(`SELECT * FROM flow_documents LIMIT ${LIMIT} OFFSET ${-1}`);', []),
  inFlow(
    "import { STATUS } from './status.js';\ndb.prepare(`SELECT * FROM flow_documents WHERE status = ${STATUS}`);",
    [],
    { 'modules/flow/server/status.ts': "export const STATUS = \"'active'\";" },
  ),
  // 重复的每一项拼出来是表名：两项连起来那种也按整句扫
  inFlow("function q(ids: number[]) { db.prepare(`SELECT * FROM flow_documents d WHERE ${ids.map(() => 'EXISTS (SELECT 1 FROM customers)').join(' AND ')}`); }", [
    customers,
  ]),
  // map 回来的不是绑定参数、别的模块的函数调用结果证明不了：照报（别的模块的常量见下面 constants）
  inFlow('function q(ids: string[]) { db.prepare(`SELECT * FROM flow_documents WHERE id IN (${ids.map((id) => id).join(\',\')})`); }', [
    foreign("ids.map((id) => id).join(',')"),
  ]),
  inFlow(
    "import { status } from '../sales/status.js';\ndb.prepare(`SELECT * FROM flow_documents WHERE status = ${status()}`);",
    [foreign('status()')],
    { 'modules/sales/server/status.ts': "export const status = () => 'active';" },
  ),
  // 拼进来的逗号让写死的名字成了表：不在表名位置的拼接也带着整句扫
  inFlow("const more = ', customers';\ndb.prepare(`SELECT * FROM flow_documents ${more}`);", [customers]),
  // 假对象的 map().join()、数组方法被改写、同名假 many、同名本地 Array 类型：证明不了是真数组，照报
  inFlow("const parts = { map: () => [loadSuffix()] };\ndb.prepare(`SELECT id FROM flow_documents ${parts.map(() => ' WHERE 0').join('')}`);", [
    foreign("parts.map(() => ' WHERE 0').join('')"),
  ]),
  inFlow("const ids = [1];\nids.map = () => [loadSuffix()];\ndb.prepare(`SELECT id FROM flow_documents WHERE id IN (${ids.map(() => '?').join(',')})`);", [
    foreign("ids.map(() => '?').join(',')"),
  ]),
  inFlow(
    "import { many } from './util.js';\nconst parts = many();\ndb.prepare(`SELECT id FROM flow_documents ${parts.map(() => ' WHERE 0').join('')}`);",
    [foreign("parts.map(() => ' WHERE 0').join('')")],
    { 'modules/flow/server/util.ts': 'export const many = () => ({ map: () => [loadSuffix()] });' },
  ),
  inFlow(
    "type Array<T> = { map(fn: () => T): string[] };\nfunction q(parts: Array<string>) { db.prepare(`SELECT id FROM flow_documents ${parts.map(() => ' WHERE 0').join('')}`); }",
    [foreign("parts.map(() => ' WHERE 0').join('')")],
  ),
  inFlow(
    "import type { Array } from './shape.js';\nfunction q(parts: Array<string>) { db.prepare(`SELECT id FROM flow_documents ${parts.map(() => ' WHERE 0').join('')}`); }",
    [foreign("parts.map(() => ' WHERE 0').join('')")],
    { 'modules/flow/server/shape.ts': 'export type Array<T> = { map(fn: () => T): string[] };' },
  ),
  // 同一常量在多次调用点按调用次数记（表名拼出来也算），单次调用的条件表达式两分支指同一常量只记一次
  inFlow("const sql = `SELECT id FROM ${loadTable()}`;\ndb.prepare(sql);\ndb.prepare(sql);", [spliced('loadTable'), spliced('loadTable')]),
  inFlow("function q(flag: boolean, part: string) { const sql = 'SELECT id FROM flow_documents ' + part; db.prepare(flag ? sql : sql); }", [foreign('part')]),
  // 同一行两处还原后才看见的跨模块读表（普通位置和表名位置内）均保留两次计数，不合并成一条
  inFlow(
    "const operator = ' IN ';\ndb.prepare(`SELECT id FROM flow_documents WHERE id${operator}customers UNION ALL SELECT id FROM flow_documents WHERE id${operator}customers`);",
    [customers, customers],
  ),
  inFlow(
    "db.prepare(`SELECT id FROM ${cond ? '(SELECT id FROM flow_documents WHERE id IN customers UNION ALL SELECT id FROM flow_documents WHERE id IN customers)' : 'flow_documents'}`);",
    [customers, customers],
  ),
  // 混合字符串相接和数值加法按 AST 边界算值：(1 + 2) 是 3 不是 12（不会误命中 CTE fin_demo12）
  inFlow("db.prepare('WITH fin_demo12 AS (SELECT id FROM flow_documents) SELECT * FROM fin_demo' + (1 + 2));", [spliced('?')]),
  inFlow("db.prepare('WITH fin_demo3 AS (SELECT id FROM flow_documents) SELECT * FROM fin_demo' + (1 + 2));", []),
  inFlow("db.prepare('SELECT id FROM flow_documents LIMIT ' + (1 + 2));", []),
  // 函数内 if 块的 var 提升到函数作用域，遮住外层 const
  inFlow("const part = ' WHERE 0';\nfunction q(cond: boolean) { if (cond) { var part = loadSql(); } db.prepare('SELECT id FROM flow_documents' + part); }", [
    spliced('part'),
  ]),
];

/** 条件分支里的模板已经带着外层整句判过：外层 WITH 起的名字照算，不脱离出来再报一次 */
const nestedBranches: OwnCase[] = [
  inFlow(
    "const scope = '(SELECT id FROM flow_documents)';\nconst extra = '';\ndb.prepare(`WITH customers AS (SELECT id FROM flow_documents) SELECT * FROM ${scope}${cond ? ` WHERE id IN customers ${extra}` : ''}`);",
    [],
  ),
  inFlow(
    "const scope = '(SELECT id FROM flow_documents)';\ndb.prepare(`SELECT * FROM ${scope}${cond ? ` WHERE id IN customers` : ''}`);",
    [customers],
  ),
];

/** 客户产品订单的文件，从单据流转的 status.ts 引进 flowStatus（status 是那个文件的内容） */
const inSales = (code: string, status: string, expect: string[]): OwnCase => ({
  file: 'modules/sales/server/sample.ts',
  code: `import { flowStatus } from '../../flow/server/status.js';\n${code}`,
  files: { 'modules/flow/server/status.ts': status },
  expect,
});
const useStatus = "db.prepare(`SELECT * FROM orders WHERE status = '${flowStatus.confirmed}'`);";
const unprovenStatus = [foreign('flowStatus.confirmed')];
const docs = "export const flowStatus = { docs: '(SELECT 1 FROM flow_documents)' } as const;";
const readsDocs = ['读 flow_documents（单据流转）'];

/** 拼进来的是不可变常量：顺着导入（跨模块也算）、对象字面量的属性、字面常量的算式追到写出来的文字，按还原出来的文字判 */
const constants: OwnCase[] = [
  inSales(useStatus, "export const flowStatus = { confirmed: 'confirmed', reversed: 'reversed' } as const;", []),
  inSales(useStatus, "const confirmed = 'confirmed';\nexport const flowStatus = { ...{ confirmed: 'x' }, confirmed };", []),
  // let 对象、属性或对象来自函数调用、后面有展开（值可能被盖掉）：追不到底，照报
  inSales(useStatus, "export let flowStatus = { confirmed: 'confirmed' };", unprovenStatus),
  inSales(useStatus, "export const flowStatus = { confirmed: readStatus() };\nfunction readStatus() { return 'confirmed'; }", unprovenStatus),
  inSales(useStatus, 'export const flowStatus = statuses();', unprovenStatus),
  inSales(useStatus, "export const flowStatus = { confirmed: 'confirmed', ...overrides };", unprovenStatus),
  // 两边都是字面常量的算式（+ - *、字符串相接）
  inFlow("const MIB = 1024 * 1024;\nconst A = 'journal', B = '_size_limit';\nconst NAME = A + B;\ndb.exec(`PRAGMA ${NAME}=${64 * MIB - 1}`);", []),
  inFlow('function q(n: number) { db.exec(`PRAGMA cache_size=${n * 1024}`); }', [foreign('n * 1024')]),
  // 还原出来的文字里有表名，照查读谁（跨模块的常量、先接到本地常量上的一样）
  inSales("db.prepare(`SELECT * FROM orders o WHERE EXISTS ${flowStatus.docs}`);", docs, readsDocs),
  inSales("const held = flowStatus.docs;\ndb.prepare(`SELECT * FROM orders o WHERE EXISTS ${held}`);", docs, readsDocs),
  // 对象属性被 Object.assign、别名、直接赋值改过（本文件和跨模块都算）：不拿初值冒充，照报
  inFlow("const parts = { tail: ' WHERE 0' };\nObject.assign(parts, { tail: loadSuffix() });\ndb.prepare('SELECT id FROM flow_documents' + parts.tail);", [
    spliced('parts.tail'),
  ]),
  inFlow("const parts = { tail: ' WHERE 0' };\nconst alias = parts;\nalias.tail = loadSuffix();\ndb.prepare('SELECT id FROM flow_documents' + parts.tail);", [
    spliced('parts.tail'),
  ]),
  inFlow("const parts = { tail: ' WHERE 0' };\nparts.tail = loadSuffix();\ndb.prepare('SELECT id FROM flow_documents' + parts.tail);", [
    spliced('parts.tail'),
  ]),
  inFlow("const parts = { tail: ' WHERE 0' };\n({ tail: parts.tail } = { tail: loadSuffix() });\ndb.prepare('SELECT id FROM flow_documents' + parts.tail);", [
    spliced('parts.tail'),
  ]),
  inFlow("const parts = { options: { tail: ' WHERE 0' } };\nconst opts = parts.options;\nopts.tail = loadSuffix();\ndb.prepare('SELECT id FROM flow_documents' + parts.options.tail);", [
    spliced('parts.options.tail'),
  ]),
  inSales(
    useStatus,
    "export const flowStatus = { confirmed: 'confirmed' } as const;\nObject.assign(flowStatus, { confirmed: loadSuffix() });",
    unprovenStatus,
  ),
];

export const proofCaseGroups: [title: string, cases: OwnCase[]][] = [
  ['回归：拼进来的不可变常量顺着导入、对象属性、字面常量算式追到文字就按文字判，追不到底的照报', constants],
  ['回归：同一个表名位置写死的前缀加插值，按表名拼出来报', gluedNames],
  ['回归：读库例外绑在登记的连接形参位置，字面量下标调用和别的接收对象一样认', receivers],
  ['回归：整句位置的模板插进来的值来历不明照报，绑定参数 ? 和证明得了的常量不算', statements],
  ['回归：条件分支里的模板按外层整句判，不脱离外层 WITH 再报一次', nestedBranches],
];
