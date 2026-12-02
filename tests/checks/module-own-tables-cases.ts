// 检查①第 5 轮复审的回归样例，module-own-tables.test.ts 照着跑：全是虚构的文件和代码文字，expect 是该报的“违反什么”。
export type OwnCase = { file: string; code: string; expect: string[]; files?: Record<string, string> };

const bank = 'modules/finance/server/cash/bank.ts';
const flow = 'modules/flow/server/sample.ts';
const sqlFile = 'modules/core/server/storage/sqlite/sql.ts';
const customers = '读 customers（客户产品订单）';
const spliced = (name: string) => `表名拼出来（拼进来的是 ${name}）`;
const foreign = (sql: string) => `SQL 不是本文件写的（${sql}）`;

/** 财务文件，从同模块的 parties/shared.ts 引进 names */
const finance = (names: string, code: string, shared: string, expect: string[]): OwnCase => ({
  file: bank,
  code: `import { one } from '../../core/index.js';\nimport { ${names} } from '../parties/shared.js';\n${code}`,
  files: { 'modules/finance/server/parties/shared.ts': shared },
  expect,
});

const splitName = 'export const scope = (tail: string) => `SELECT * FROM fin_events WHERE id IN cus${tail}`;';
const picked = "export const picked = (mine: boolean) => `SELECT id FROM ${mine ? 'fin_events' : 'customers'}`;";

const wholeStatement: OwnCase[] = [
  finance('scope', "one(db, schema, scope('tomers'));", splitName, [spliced("scope('tomers')")]),
  finance('scope', "db.prepare(`SELECT * FROM (${scope('tomers')})`);", splitName, [spliced('scope')]),
  { file: bank, code: "const part = 'customer';\ndb.prepare(`SELECT * FROM fin_events WHERE id IN ${part}s`);", expect: [spliced('part')] },
  finance(
    'pair',
    "db.prepare(`SELECT * FROM (${pair('tom', 'ers')})`);",
    'export const pair = (a: string, b: string) => `SELECT 1 FROM cus${a}${b}`;',
    [spliced('pair')],
  ),
  // 外层 WITH 起的名字，整句里一起算
  { file: flow, code: "const scope = 'customers';\ndb.prepare(`WITH customers AS (SELECT id FROM flow_documents) SELECT * FROM ${scope}`);", expect: [] },
  finance(
    'every',
    'db.prepare(`WITH customers AS (SELECT id FROM fin_events) SELECT * FROM (${every})`);',
    "export const every = 'SELECT * FROM customers';",
    [],
  ),
  // 拼进来的逗号让后面写死的名字变成了表
  { file: bank, code: "const part = 'fin_events,';\ndb.prepare(`SELECT * FROM ${part} customers`);", expect: [customers] },
  { file: bank, code: "const part = flag ? 'fin_events' : 'customers';\ndb.prepare(`SELECT * FROM ${part}`);", expect: [customers] },
  // 条件是实参给定的 true、false：只走那一边
  finance('picked', 'db.prepare(`SELECT * FROM (${picked(true)})`);', picked, []),
  finance('picked', 'db.prepare(`SELECT * FROM (${picked(false)})`);', picked, [customers]),
];

const bare = (code: string, expect: string[]): OwnCase => ({
  file: flow,
  code: `import { scope } from './shared.js';\n${code}`,
  files: { 'modules/flow/server/shared.ts': "export const scope = 'customers';" },
  expect,
});
const cross = (fragment: string, expect: string[]): OwnCase => ({
  file: flow,
  code: "import { scope } from '../../sales/server/shared.js';\ndb.prepare('SELECT * FROM flow_documents WHERE id ' + scope);",
  files: { 'modules/sales/server/shared.ts': `export const scope = ${fragment};` },
  expect,
});
// 别的模块的常量片段拼进整句：追得到文字就带着整句按读到的表判，另记一条拼进别的模块的片段
const crossed = '拼进别的模块写的 SQL 片段（scope，modules/sales/server/shared.ts）';

const bareIn: OwnCase[] = [
  bare('db.prepare(`SELECT * FROM flow_documents WHERE id IN ${scope}`);', [customers]),
  { file: flow, code: "const part = 'main.customers';\ndb.prepare(`SELECT * FROM flow_documents WHERE id NOT IN ${part}`);", expect: [customers] },
  { file: flow, code: 'function q(marks: string) { db.prepare(`SELECT * FROM flow_documents WHERE id IN ${marks}`); }', expect: [spliced('marks')] },
  { file: flow, code: "const marks = \"('a','b')\";\ndb.prepare(`SELECT * FROM flow_documents WHERE id IN ${marks} AND id IN (${more}) AND id IN (?,?)`);", expect: [foreign('more')] },
  cross("'IN customers'", [customers, crossed]),
  cross("'NOT IN main.customers'", [customers, crossed]),
  cross("\"IN ('a','b')\"", []),
];

const forwarding = (body: string, expect: string[]): OwnCase => ({
  file: sqlFile,
  code: `export function exists(db: DatabaseSync, sql: string) { ${body} }`,
  expect,
});

const receiver: OwnCase[] = [
  forwarding('return db.prepare(sql);', []),
  forwarding('return other.db.prepare(sql);', [foreign('sql')]),
  forwarding('db = other.db; return db.prepare(sql);', [foreign('sql')]),
  forwarding('{ const db = other.db; return db.prepare(sql); }', [foreign('sql')]),
];

const text = "'SELECT * FROM fin_events'";
const own = (code: string, expect: string[]): OwnCase => ({ file: bank, code: `import { one } from '../../core/index.js';\n${code}`, expect });

const mutable: OwnCase[] = [
  own(`const text = ${text};\none(db, schema, text);`, []),
  own(`let text = ${text};\ntext = loadSql();\none(db, schema, text);`, [foreign('text')]),
  own(`function q() { let text = ${text}; return one(db, schema, text); }`, [foreign('text')]),
  own(`var text = ${text};\ndb.prepare(text);`, [foreign('text')]),
];

const statements = `export const scope = ${text};\nexport const every = 'SELECT * FROM customers';`;
const relay = (body: string, expect: string[]) => finance('scope, every', `function load(input: string) { ${body} }`, statements, expect);

const localAlias: OwnCase[] = [
  relay('const held = scope; return one(db, schema, held);', []),
  relay('const held = every; const again = held as string; return one(db, schema, again);', [customers]),
  relay('let held = scope; return one(db, schema, held);', [foreign('held')]),
  relay('const held = pick(scope); return one(db, schema, held);', [foreign('held')]),
  relay('const held = input; return one(db, schema, held);', [foreign('held')]),
];

export const caseGroups: [title: string, cases: OwnCase[]][] = [
  ['回归：按文字判的片段带着调用点还原成整句再扫，名字有一截是拼出来的照报', wholeStatement],
  ['回归：裸 IN、NOT IN 后面拼进来的和跨模块片段里的 IN 表名都认，括号里的值列表照常不算', bareIn],
  ['回归：读库例外的转交，接收对象得是这个函数自己的数据库形参', receiver],
  ['回归：let、var 绑定不当成写出来的 SQL 文字', mutable],
  ['回归：同模块导入的整句经函数里的不可变别名再传，沿别名追到定义', localAlias],
];
