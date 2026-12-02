// 读也只由主人（检查名 own-tables）：服务端每个文件的 SQL 只碰本文件终态模块的表，和 module-baseline/own-tables.json 比，只许变小。
// - 拦什么：SQL 里读、写、建（含建索引、建触发器）、删别的终态模块的表（往下读基础的表也拦，建表目录和装配也不例外）；
//   表名位置是拼出来的读写和建表（含 FROM (${relation})、裸 IN ${x}、名字后半截拼的 cus${x}）；拼进从别的模块导入的 SQL 片段；
//   交给读写库函数的 SQL 不是本文件写出来的（let、var 绑定也算不是），或整句里拼进了证明不了的值；修好了没跑更新命令把基线改小。
// - 证明不了就报：追得到写出来的字面量的拼接（不可变常量含跨模块的、只读对象字面量属性、字面常量算式、本模块片段函数带实参、
//   未篡改真数组的 map().join()）带着外层还原成整句按读到的表判，别的照报；财务分页入口 pageSql、静态计算下标和别名化的 prepare/exec 一样认。
// - 已知边界：除已登记的读库函数和 pageSql 之外的自定义包装函数，调用处不按整句查；运行时动态下标认不出；PRAGMA 参数字符串里的
//   表名不按表拆解；整句里的表没登记主人不算（设计如此）。
// - 为什么：重写一个模块只要出口不变，别的模块一个文件都不用动。
// - 被拦了先想什么办法：问表主人模块的出口函数拿数据或改数据；低层要用高层的表，改成调用方传入或高层登记实现；值改成绑定参数 ?。
// - 例外登记在哪：读库入口在 module-own-tables.ts 的 foreignSqlExceptions（绑定函数、SQL 形参和连接形参的位置、交给的方法）；
//   存量记在 module-baseline/own-tables.json。部分回归样例在 module-own-tables-cases.ts、module-own-tables-cases-proof.ts。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselineProblems } from './module-baseline.js';
import { caseGroups } from './module-own-tables-cases.js';
import { proofCaseGroups } from './module-own-tables-cases-proof.js';
import {
  foreignSqlExceptions,
  ownTableViolations,
  projectOwnTableViolations,
  staleForeignSqlExceptions,
  type CheckEnv,
} from './module-own-tables.js';
import { sqlFacts } from './module-sql.js';

const check = (file: string, code: string, env?: CheckEnv) => ownTableViolations(file, sqlFacts(file, code), env);
const whats = (file: string, code: string, env?: CheckEnv) => check(file, code, env).map((v) => v.what);

for (const [title, cases] of [...caseGroups, ...proofCaseGroups])
  test(title, () => {
    for (const c of cases) assert.deepEqual(whats(c.file, c.code, { readFile: (f) => c.files?.[f] }), c.expect, c.code);
  });

test('服务端每个文件的 SQL 只碰自己终态模块的表，存量只许变少（和基线比）', () => {
  const now = projectOwnTableViolations();
  assert.deepEqual(
    baselineProblems('own-tables', now),
    [],
    'SQL 只碰本文件终态模块自己的表（往下读基础的表也不行）：别的模块的表改走主人模块的出口函数，低层用高层改走调用方传入或登记',
  );
});

test('foreignSqlExceptions 只放过已登记转发函数各自收的 SQL 参数，同文件额外函数照拦，缺项即报过期', () => {
  assert.deepEqual(staleForeignSqlExceptions(), []);
  const sqlFile = 'modules/core/server/storage/sqlite/sql.ts';
  assert.deepEqual(check(sqlFile, 'export function one(db: DatabaseSync, s: unknown, sql: string) { return db.prepare(sql); }'), []);
  // 同文件另加未登记函数或转发别的参数照拦
  assert.deepEqual(
    check(
      sqlFile,
      'export function one(db: DatabaseSync, s: unknown, sql: string) { return db.prepare(sql); }\nfunction rogue(db: DatabaseSync, input: string) { db.exec(input); }',
    ),
    [{ module: '基础', file: sqlFile, line: 2, what: 'SQL 不是本文件写的（input）' }],
  );
  const stale = staleForeignSqlExceptions(
    foreignSqlExceptions,
    [sqlFile],
    (f) => sqlFacts(f, 'function rogue(db: DatabaseSync, input: string) { db.exec(input); }'),
  );
  assert.equal(stale.length, 4);
  // 交给 prepare 的不是登记的那个连接形参：一样算过期
  const wrongDb = 'export function one(connection: DatabaseSync, sql: string, db: DatabaseSync) { return db.prepare(sql); }';
  assert.equal(staleForeignSqlExceptions([foreignSqlExceptions[0]], [sqlFile], (f) => sqlFacts(f, wrongDb)).length, 1);
});

test('回归：读、写、建（含建索引、建触发器、单引号表名）别的终态模块的表都拦，sqlite_sequence 归基础按主人查', () => {
  assert.deepEqual(check('modules/flow/server/sample.ts', "one(db, row, 'SELECT name FROM customers WHERE id=?', id)"), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 1, what: '读 customers（客户产品订单）' },
  ]);
  assert.deepEqual(check('modules/sales/server/sample.ts', "many(db, row, 'SELECT record_id FROM record_lifecycle WHERE entity=?', e)"), [
    { module: '客户产品订单', file: 'modules/sales/server/sample.ts', line: 1, what: '读 record_lifecycle（基础）' },
  ]);
  assert.deepEqual(check('modules/flow/server/sample.ts', "one(db, row, 'SELECT seq FROM sqlite_sequence WHERE name=?', 'orders')"), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 1, what: '读 sqlite_sequence（基础）' },
  ]);
  assert.deepEqual(check('modules/flow/server/sample.ts', "db.prepare('UPDATE sqlite_sequence SET seq=2 WHERE name=?').run('orders')"), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 1, what: '写 sqlite_sequence（基础）' },
  ]);
  // 表名位置带单引号（读、删、插）
  assert.deepEqual(
    whats('modules/flow/server/sample.ts', 'db.exec("SELECT * FROM \'customers\'; DELETE FROM \'orders\'; INSERT INTO \'products\'(name) VALUES(\'x\')")'),
    ['读 customers（客户产品订单）', '写 orders（客户产品订单）', '写 products（客户产品订单）'],
  );
  // 建表、建索引、建触发器
  assert.deepEqual(check('modules/core/schema/tables/sales.ts', "export const s = 'CREATE TABLE orders(id INTEGER PRIMARY KEY) STRICT';"), [
    { module: '基础', file: 'modules/core/schema/tables/sales.ts', line: 1, what: '建 orders（客户产品订单）' },
  ]);
  assert.deepEqual(
    whats(
      'modules/flow/server/sample.ts',
      "db.exec('CREATE UNIQUE INDEX IF NOT EXISTS o_num ON main.orders(number); CREATE TEMP TRIGGER review_trg AFTER UPDATE OF state ON main.customers WHEN EXISTS (SELECT 1 FROM orders) BEGIN UPDATE fin_events SET version=1; END')",
    ),
    ['读 orders（客户产品订单）', '写 fin_events（财务）', '建 orders（客户产品订单）', '建 customers（客户产品订单）'],
  );
  assert.deepEqual(check('server/app.ts', "one(db, row, 'SELECT id FROM users WHERE id=?', id)"), [
    { module: '装配', file: 'server/app.ts', line: 1, what: '读 users（账号）' },
  ]);
});

test('回归：括号包表与括号内插值、SQL 注释后表名、跨模块 SQL 片段拼接、外部 SQL 与伪造财务同名拼接都拦住', () => {
  assert.deepEqual(whats('modules/flow/server/sample.ts', "many(db, row, 'SELECT * FROM ((customers c, orders o))')"), [
    '读 customers（客户产品订单）',
    '读 orders（客户产品订单）',
  ]);
  assert.deepEqual(check('modules/flow/server/sample.ts', 'many(db, row, `SELECT * FROM (${relation})`)'), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 1, what: '表名拼出来（拼进来的是 relation）' },
  ]);
  assert.deepEqual(whats('modules/flow/server/sample.ts', "many(db, row, 'SELECT id FROM /* 取客户 */ customers')"), [
    '读 customers（客户产品订单）',
  ]);
  assert.deepEqual(check('modules/flow/server/sample.ts', 'many(db, row, `SELECT id\nFROM -- 取客户\ncustomers`)'), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 3, what: '读 customers（客户产品订单）' },
  ]);
  assert.deepEqual(
    whats('modules/flow/server/sample.ts', 'db.exec(\'UPDATE "main"."fin_events" SET status=1; CREATE TABLE main.`orders`(id INT)\')'),
    ['写 fin_events（财务）', '建 orders（客户产品订单）'],
  );
  assert.deepEqual(
    check('modules/flow/server/sample.ts', "import { readOrders } from './sql.js';\ndb.prepare(readOrders()).all();"),
    [{ module: '单据流转', file: 'modules/flow/server/sample.ts', line: 2, what: 'SQL 不是本文件写的（readOrders()）' }],
  );
  // 跨模块导入写出来的 SQL 子查询片段（含经出口 index.ts 重导出）并拼进 WHERE id IN 后面
  const virtualFiles: Record<string, string> = {
    'modules/sales/server/index.ts': "export { scope } from './scope.js';\nexport const plain = 'active';",
    'modules/sales/server/scope.ts': "export const scope = '(SELECT id FROM customers)';",
  };
  const env: CheckEnv = { readFile: (f) => virtualFiles[f] };
  assert.deepEqual(
    check(
      'modules/flow/server/sample.ts',
      "import { scope, plain } from '../../sales/server/index.js';\ndb.prepare('SELECT * FROM flow_documents WHERE status=' + plain + ' AND id IN ' + scope).all();",
      env,
    ),
    // 别的模块的常量追得到文字：值常量不报，片段按读到的表判，另记拼进别的模块的片段
    [
      { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 2, what: '读 customers（客户产品订单）' },
      { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 2, what: '拼进别的模块写的 SQL 片段（scope，modules/sales/server/scope.ts）' },
    ],
  );
  // 同模块内部导入的片段不误报跨模块片段
  assert.deepEqual(
    check(
      'modules/sales/server/sample.ts',
      "import { scope } from './index.js';\ndb.prepare('SELECT * FROM orders WHERE customer_id IN ' + scope).all();",
      env,
    ),
    [],
  );
  // 财务登记文件里若把同名常量改成业务表字面量，按读别人的表照拦
  assert.deepEqual(
    whats('modules/finance/server/base/query.ts', 'const table = "customers"; db.prepare(`SELECT * FROM ${table}`).all();'),
    ['读 customers（客户产品订单）'],
  );
  assert.deepEqual(
    whats('modules/finance/server/parties/deposits-interest.ts', 'const effectiveInterest = "customers"; db.prepare(`SELECT * FROM ${effectiveInterest}`).all();'),
    ['读 customers（客户产品订单）'],
  );
});

test('回归：同一个 WITH 先收齐全部名字（后声明 CTE 不误报），跨语句与外层不泄漏，表情不偏行号', () => {
  // 同一个 WITH 里前项引用后声明的同名 CTE 不误报
  assert.deepEqual(
    check(
      'modules/flow/server/sample.ts',
      "db.exec('WITH other AS (SELECT id FROM customers), customers AS (SELECT 1 AS id) SELECT * FROM other')",
    ),
    [],
  );
  // 下一条语句里的同名表不是前一条的 CTE
  assert.deepEqual(
    check('modules/flow/server/sample.ts', 'db.exec(`WITH customers AS (SELECT 1 AS id) SELECT id FROM customers;\nSELECT id FROM customers;`)'),
    [{ module: '单据流转', file: 'modules/flow/server/sample.ts', line: 2, what: '读 customers（客户产品订单）' }],
  );
  // 子查询里的 CTE 不外泄到外层
  assert.deepEqual(
    whats(
      'modules/flow/server/sample.ts',
      "db.exec('SELECT id FROM customers WHERE EXISTS (WITH customers AS (SELECT 1 AS id) SELECT id FROM customers)')",
    ),
    ['读 customers（客户产品订单）'],
  );
  // 引号里放多个表情（UTF-16 代理对）后，同一行和下一行的表名行号都不偏移
  const emojis = '🙂'.repeat(15);
  assert.deepEqual(check('modules/flow/server/sample.ts', `db.exec(\`SELECT '${emojis}' FROM customers\nWHERE id = 1\`)`), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 1, what: '读 customers（客户产品订单）' },
  ]);
  assert.deepEqual(check('modules/flow/server/sample.ts', 'db.exec(`SELECT \'🙂\'\nFROM customers`)'), [
    { module: '单据流转', file: 'modules/flow/server/sample.ts', line: 2, what: '读 customers（客户产品订单）' },
  ]);
});

test('回归：自己的表、SQLite 只读伪表（仅读放过、写照拦）、注释与值字符串、通过证明的财务拼接不误报', () => {
  const financeQueryOk = [
    "type FinanceIdTable = 'fin_events' | 'fin_cash_accounts';",
    'export function row(db: DatabaseSync, table: FinanceIdTable) { return db.prepare(`SELECT * FROM ${table} WHERE id=?`); }',
  ].join('\n');
  const financeFragOk = [
    "const effectiveInterest = 'fin_interest i JOIN fin_vouchers iv ON iv.id=i.voucher_id';",
    'db.prepare(`SELECT * FROM ${effectiveInterest}`).all();',
  ].join('\n');
  const allowed: [file: string, code: string][] = [
    ['modules/sales/server/sample.ts', "db.exec('CREATE TABLE orders(id INT); CREATE INDEX o_idx ON orders(id); INSERT INTO customers(name) VALUES(?)')"],
    ['modules/sales/server/sample.ts', "many(db, r, \"SELECT * FROM orders WHERE status='customers'\")"],
    ['modules/core/schema/upgrade.ts', "one(db, r, 'SELECT seq FROM sqlite_sequence'); db.prepare('UPDATE sqlite_sequence SET seq=1').run()"],
    ['modules/sales/server/sample.ts', "many(db, r, 'SELECT name FROM sqlite_master UNION ALL SELECT name FROM sqlite_schema')"],
    ['modules/sales/server/sample.ts', "many(db, r, 'SELECT name FROM pragma_table_info(?)', 'orders')"],
    ['modules/sales/server/sample.ts', "many(db, r, 'SELECT o.id FROM orders o, json_each(?) j, json_tree(?) t WHERE o.id=j.value', ids, tree)"],
    ['modules/sales/server/sample.ts', "many(db, r, 'WITH RECURSIVE customers(id) AS (VALUES(1) UNION ALL SELECT id+1 FROM customers WHERE id<2) SELECT * FROM customers')"],
    ['modules/sales/server/sample.ts', "db.exec('-- SELECT * FROM fin_events\\n/* UPDATE customers SET name=1 */ SELECT id FROM orders')"],
    ['modules/sales/server/sample.ts', "many(db, r, 'SELECT id FROM orders' + (cond ? ' WHERE id=?' : ''), id)"],
    ['modules/finance/server/base/query.ts', financeQueryOk],
    ['modules/finance/server/parties/deposits-interest.ts', financeFragOk],
  ];
  for (const [file, code] of allowed) assert.deepEqual(check(file, code), [], `${file}: ${code}`);
  assert.deepEqual(whats('modules/sales/server/sample.ts', "db.exec('UPDATE sqlite_master SET sql=null; DELETE FROM sqlite_schema')"), [
    '写 sqlite_master（SQLite）',
    '写 sqlite_schema（SQLite）',
  ]);
  assert.deepEqual(
    whats('modules/sales/server/sample.ts', "many(db, r, 'WITH fin_events AS (SELECT id FROM orders) SELECT * FROM main.fin_events')"),
    ['读 fin_events（财务）'],
  );
});

test('回归：JOIN 后面再用逗号连的表（含括号里、USING 之后）照认，CREATE VIRTUAL TABLE 算建', () => {
  const sql = (stmt: string) => whats('modules/flow/server/sample.ts', `many(db, r, '${stmt}')`);
  const customers = ['读 customers（客户产品订单）'];
  assert.deepEqual(sql('SELECT c.* FROM flow_documents d JOIN flow_documents e ON d.id=e.id, customers c'), customers);
  assert.deepEqual(sql('SELECT 1 FROM flow_documents d LEFT OUTER JOIN flow_documents e USING (id), customers, orders'), [
    ...customers,
    '读 orders（客户产品订单）',
  ]);
  assert.deepEqual(sql('SELECT 1 FROM (flow_documents d NATURAL JOIN flow_documents e, customers) WHERE d.id=?'), customers);
  assert.deepEqual(sql('SELECT 1 FROM flow_documents d JOIN flow_documents e ON d.id IN (e.id, e.id) AND e.id=?, customers'), customers);
  // 清单到 WHERE、ORDER BY、DO UPDATE SET 这类词为止：后面逗号分开的是列，不是表
  assert.deepEqual(sql('SELECT 1 FROM flow_documents d JOIN flow_documents e ON d.id=e.id WHERE d.id=? ORDER BY d.id, customers'), []);
  assert.deepEqual(
    sql('INSERT INTO flow_documents SELECT * FROM flow_documents ON CONFLICT(id) DO UPDATE SET number=1, customers=2'),
    [],
  );
  assert.deepEqual(whats('modules/flow/server/sample.ts', "db.exec('CREATE VIRTUAL TABLE main.products USING fts5(id)')"), [
    '建 products（客户产品订单）',
  ]);
  assert.deepEqual(whats('modules/flow/server/sample.ts', "db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS orders USING fts5(id)')"), [
    '建 orders（客户产品订单）',
  ]);
});

test('回归：跨模块 SQL 片段经默认导出、先导入再转出，和直接具名导入一个结果', () => {
  const origin = 'modules/sales/server/origin.ts';
  const turn = 'modules/sales/server/turn.ts';
  const literal = "'(SELECT id FROM customers)'";
  const named = `export const scope = ${literal};`;
  const cases: [name: string, importClause: string, from: string, files: Record<string, string>][] = [
    ['默认导出字面量', 'scope', 'origin', { [origin]: `export default ${literal};` }],
    ['默认导出本地常量', 'scope', 'origin', { [origin]: `const own = ${literal};\nexport default own;` }],
    ['默认导出函数', 'scope', 'origin', { [origin]: `export default function make() { return ${literal}; }` }],
    ['常量改名成默认导出', 'scope', 'origin', { [origin]: `const own = ${literal};\nexport { own as default };` }],
    ['导入后转出', '{ scope }', 'turn', { [origin]: named, [turn]: "import { scope } from './origin.js';\nexport { scope };" }],
    ['改名导入后转出', '{ scope }', 'turn', { [origin]: named, [turn]: "import { scope as s } from './origin.js';\nexport { s as scope };" }],
    ['默认导入后默认导出', 'scope', 'turn', { [origin]: `export default ${literal};`, [turn]: "import s from './origin.js';\nexport default s;" }],
    ['默认转出', '{ scope }', 'turn', { [origin]: `export default ${literal};`, [turn]: "export { default as scope } from './origin.js';" }],
    // 不改运行时值的包层、本地常量转手
    ['默认导出带括号和 as const', 'scope', 'origin', { [origin]: `export default (${literal} as const);` }],
    ['satisfies', '{ scope }', 'origin', { [origin]: `export const scope = ${literal} satisfies string;` }],
    ['断言和非空', '{ scope }', 'origin', { [origin]: `export const scope = (<string>${literal})!;` }],
    ['函数返回带包层', '{ scope }', 'origin', { [origin]: `export function scope() { return ${literal} as const; }` }],
    ['导入后当常量转出', '{ scope }', 'turn', { [origin]: named, [turn]: "import { scope as original } from './origin.js';\nexport const scope = original;" }],
    ['常量链转出', '{ scope }', 'turn', { [origin]: named, [turn]: "import * as o from './origin.js';\nimport { scope as a } from './origin.js';\nconst mid = a as string;\nexport const scope = (mid);" }],
  ];
  for (const [name, clause, from, files] of cases) {
    const used = name.includes('函数') ? 'scope()' : 'scope';
    const code = `import ${clause} from '../../sales/server/${from}.js';\ndb.prepare('SELECT * FROM flow_documents WHERE id IN ' + ${used}).all();`;
    const env: CheckEnv = { readFile: (f) => files[f] };
    // 跨模块的 IN 后面和 FROM 后面一样：常量追得到文字按读到的表记一条（别的模块的函数追不进去，记表名拼出来），跨模块片段记一条
    const read = name.includes('函数') ? '表名拼出来（拼进来的是 scope）' : '读 customers（客户产品订单）';
    assert.deepEqual(whats('modules/flow/server/sample.ts', code, env), [read, `拼进别的模块写的 SQL 片段（scope，${origin}）`], name);
    assert.deepEqual(
      check('modules/sales/server/sample.ts', code.replace("'../../sales/server/", "'./").replace('flow_documents', 'orders'), env),
      [],
      name + '（同模块不报）',
    );
  }
  // 引用的这一边先接到本地常量、拼的时候带断言，一样认
  const alias = "import { scope } from '../../sales/server/origin.js';\nconst held = scope;\ndb.prepare('SELECT * FROM flow_documents WHERE id IN ' + (held as string));";
  assert.deepEqual(whats('modules/flow/server/sample.ts', alias, { readFile: (f) => (f === origin ? named : undefined) }), [
    '读 customers（客户产品订单）',
    `拼进别的模块写的 SQL 片段（scope，${origin}）`,
  ]);
});

test('回归：财务拼表的类型证明按使用处解析绑定，每个值都得是登记给财务的表名字面量', () => {
  const file = 'modules/finance/server/base/query.ts';
  const dynamic = ['表名拼出来（拼进来的是 table）'];
  const read = 'db.prepare(`SELECT * FROM ${table}`);';
  const query = (types: string, signature = '(db: DatabaseSync, table: FinanceIdTable)') =>
    whats(file, `${types}\nfunction row${signature} { ${read} }`);
  const union = "type FinanceIdTable = 'fin_events' | Extra;\ntype Extra = ('fin_cash_documents' | never);";
  assert.deepEqual(query(union), []);
  assert.deepEqual(query(union, '<K extends FinanceIdTable>(db: DatabaseSync, table: K)'), []);
  for (const bad of [
    '`fin_${string}`',
    "'fin_events' | `fin_${string}`",
    "'fin_events' | 'customers'",
    "'fin_events x, y'",
    'string',
    '{ [K in keyof Tables]: K extends `fin_${string}` ? K : never }[keyof Tables]',
    "'fin_events' | FinanceIdTable",
  ])
    assert.deepEqual(query(`type FinanceIdTable = ${bad};`), dynamic, bad);
  // 使用处的同名局部类型别名、同名类型参数遮住文件顶部的
  const outer = "type FinanceIdTable = 'fin_events';\n";
  const local = `type FinanceIdTable = 'customers'; function inner(table: FinanceIdTable) { ${read} }`;
  assert.deepEqual(whats(file, `${outer}function row(db: DatabaseSync) { ${local} }`), dynamic);
  assert.deepEqual(whats(file, `${outer}function row(db: DatabaseSync, k: number) { switch (k) { case 1: ${local} } }`), dynamic);
  assert.deepEqual(query(union, '<FinanceIdTable extends string>(db: DatabaseSync, table: FinanceIdTable)'), dynamic);
});

test('回归：财务拼表的证明——片段函数里再拼进的参数要算得出来源', () => {
  const fragment = (code: string) => whats('modules/finance/server/cash/invoice-matching.ts', code);
  const use = 'db.prepare(`SELECT * FROM ${snapshotLines(fragment)}`).all();';
  const into = 'const snapshotLines = (part: string) => `(SELECT id FROM fin_events WHERE id IN ${part})`;\n';
  const inDefinition = '表名拼出来（拼进来的是 part）'; // 片段函数写在这个文件里，定义处的 IN ${part} 也记一条
  const unproven = [inDefinition, '表名拼出来（拼进来的是 snapshotLines）'];
  // 调用处的自由字符串参数拼进了片段：算不出来源
  assert.deepEqual(fragment(`${into}function query(db: DatabaseSync, fragment: string) { ${use} }`), unproven);
  // 局部变量、外层函数的参数转手、缺实参又没默认值，一样算不出
  assert.deepEqual(fragment(`${into}function query(db: DatabaseSync, input: string) { const fragment = input; ${use} }`), unproven);
  assert.deepEqual(
    fragment(`${into}const wrap = (x: string) => snapshotLines(x);\nfunction query(db: DatabaseSync, y: string) { db.prepare(\`SELECT * FROM \${snapshotLines(wrap(y))}\`).all(); }`),
    unproven,
  );
  assert.deepEqual(fragment(`${into}db.prepare(\`SELECT * FROM \${snapshotLines()}\`).all();`), unproven);
  // 实参是读别的表的文字：带着实参还原出来按读到的表拦（实参那段文字跟着整句判，不单独再记）
  const foreignArgument = `${into}db.prepare(\`SELECT * FROM \${snapshotLines('(SELECT id FROM customers)')}\`).all();`;
  assert.deepEqual(fragment(foreignArgument), [inDefinition, '读 customers（客户产品订单）']);
  // 算得出来源的照常通过：字面量实参、默认值、只当条件用的参数
  for (const ok of [
    `${into}db.prepare(\`SELECT * FROM \${snapshotLines('(SELECT value FROM json_each(?))')}\`).all();`,
    "const snapshotLines = (column = 'snapshot') => `json_each(${column},'$.doc.lines')`;\ndb.prepare(`SELECT * FROM ${snapshotLines()}`).all();",
    [
      "const reversed = (v: string, posted = false) => `EXISTS(SELECT 1 FROM fin_vouchers x WHERE x.id=${v}.id AND x.status ${posted ? \"='a'\" : \"<>'b'\"})`;",
      "const snapshotLines = (posted: boolean) => `(SELECT 1 FROM fin_vouchers av WHERE ${reversed('av', posted)})`;",
      'function query(db: DatabaseSync, posted: boolean) { db.prepare(`SELECT * FROM ${snapshotLines(posted)}`).all(); }',
    ].join('\n'),
  ])
    assert.deepEqual(fragment(ok), ok.startsWith(into) ? [inDefinition] : [], ok);
});

test('回归：读库入口的例外只放过原样把自己的 sql 形参交给 prepare 的那一处', () => {
  const sqlFile = 'modules/core/server/storage/sqlite/sql.ts';
  const foreign = (sql: string) => [`SQL 不是本文件写的（${sql}）`];
  for (const body of [
    'return db.exec(sql);',
    "sql = obtainSql(); return db.prepare(sql);",
    "sql += suffix; return db.prepare(sql);",
    '[sql] = parts; return db.prepare(sql);',
    'for (sql of parts) db.prepare(sql);',
  ])
    assert.deepEqual(whats(sqlFile, `export function exists(db: DatabaseSync, sql: string) { ${body} }`), foreign('sql'), body);
  // 登记的那一处之外，同一个函数里另交给 exec 的照报
  assert.deepEqual(whats(sqlFile, 'export function exists(db: DatabaseSync, sql: string) { db.exec(sql); return db.prepare(sql); }'), foreign('sql'));
  const stale = staleForeignSqlExceptions(foreignSqlExceptions, [sqlFile], (f) =>
    sqlFacts(f, 'export function exists(db: DatabaseSync, sql: string) { return db.exec(sql); }'),
  );
  assert.equal(stale.length, 4, '只剩交给 exec 的，prepare 的登记算过期');
  // 形参带默认值就不是只转发调用方给的 SQL；一条登记只放过一处，第二次照报
  const withDefault = 'export function exists(db: DatabaseSync, sql: string = loadSql()) { return db.prepare(sql); }';
  assert.deepEqual(whats(sqlFile, withDefault), foreign('sql'));
  const twice = 'export function exists(db: DatabaseSync, sql: string) {\n  db.prepare(sql);\n  return db.prepare(sql);\n}';
  assert.deepEqual(check(sqlFile, twice), [{ module: '基础', file: sqlFile, line: 3, what: 'SQL 不是本文件写的（sql）' }]);
  // 同名形参、局部变量遮住写出来的常量：按绑定认，不按名字认
  const top = 'const fake = "SELECT 1";\n';
  for (const code of [
    `${top}function load(db: DatabaseSync, fake: string) { return db.exec(fake); }`,
    `${top}function load(db: DatabaseSync) { const fake = obtainSql(); return db.exec(fake); }`,
    'function other() { const fake = "SELECT 1"; }\nimport { fake } from \'./sql.js\';\ndb.exec(fake);',
  ])
    assert.deepEqual(whats('modules/flow/server/sample.ts', code), foreign('fake'), code);
  for (const code of [
    `${top}function load(db: DatabaseSync) { return db.prepare(fake); }`,
    'function load(db: DatabaseSync) { const fake = "SELECT 1"; if (db) { return db.prepare(fake); } }',
    'function load(db: DatabaseSync, k: number) { switch (k) { case 1: const fake = "SELECT 1"; return db.prepare(fake); } }',
  ])
    assert.deepEqual(whats('modules/flow/server/sample.ts', code), [], code);
});

test('回归：SQL 文字里有 U+2028、U+2029 时行号照 TypeScript 的源码位置算', () => {
  for (const sep of ['\u2028', '\u2029']) {
    const lines = (code: string) => check('modules/flow/server/sample.ts', code).map((v) => v.line);
    assert.deepEqual(lines(`db.exec(\`SELECT 'start${sep}end'\nFROM customers\`)`), [3], '模板里的分行符');
    assert.deepEqual(lines(`db.exec(\`SELECT '\\n${sep}end'\r\nFROM customers\`)`), [3], '模板里还有转义和 CRLF');
    assert.deepEqual(lines(`db.exec("SELECT 'a${sep}b' FROM customers")`), [2], '普通字符串里的分行符');
    assert.deepEqual(lines(`db.exec("SELECT 1 \\${sep}FROM customers")`), [2], '反斜杠续行');
  }
});

test('回归：IN、NOT IN 后面直接跟表名算读它，财务片段的实参拼到 IN 后面照这个规则看', () => {
  const sql = (where: string) => whats('modules/flow/server/sample.ts', `db.prepare('SELECT * FROM flow_documents WHERE ${where}').all();`);
  assert.deepEqual(sql('id IN customers'), ['读 customers（客户产品订单）']);
  assert.deepEqual(sql('id NOT IN main.orders AND id=?'), ['读 orders（客户产品订单）']);
  assert.deepEqual(sql('id IN (1,2) AND id IN (SELECT value FROM json_each(?)) AND id IN json_each(?)'), []);
  assert.deepEqual(whats('modules/flow/server/sample.ts', "db.exec('WITH customers AS (SELECT 1 AS id) SELECT * FROM flow_documents WHERE id IN customers')"), []);
  const into = 'const snapshotLines = (part: string) => `(SELECT id FROM fin_events WHERE id IN ${part})`;\n';
  const use = (argument: string) =>
    whats('modules/finance/server/cash/invoice-matching.ts', `${into}db.prepare(\`SELECT * FROM \${snapshotLines(${argument})}\`).all();`);
  const inDefinition = '表名拼出来（拼进来的是 part）'; // 片段函数写在这个文件里，定义处的 IN ${part} 也记一条
  // 实参还原得出来：带着它拼成整句，按 IN 后面读到的表判
  const readsCustomers = [inDefinition, '读 customers（客户产品订单）'];
  for (const argument of ["'customers'", "'main.customers'", "'(SELECT id FROM customers)'"])
    assert.deepEqual(use(argument), readsCustomers, argument);
  assert.deepEqual(use("'fin_cash_documents'"), [inDefinition]);
  assert.deepEqual(use("'(1,2)'"), [inDefinition]);
});

test('回归：同模块别的文件导入的写出来的片段，按它实际读的表判，不一律记表名拼出来', () => {
  const shared = 'modules/finance/server/parties/shared.ts';
  const files: Record<string, string> = {
    [shared]: [
      "import { active } from '../base/pairs.js';",
      'export const openItems = `SELECT o.* FROM fin_obligations o WHERE NOT ${active("o")}`;',
      "export const lines = (column = 'snapshot') => `json_each(${column},'$.lines')`;",
      "export const foreign = 'SELECT id FROM customers UNION SELECT id FROM customers';",
      'export const picked = (list: string) => `SELECT id FROM fin_events WHERE id IN ${list}`;',
      'export const joined = (table: string) => `SELECT * FROM ${table}`;',
      'export const filtered = (value: string) => `SELECT * FROM fin_events WHERE id=${value}`;',
      "export const named = 'WITH customers AS (SELECT id FROM fin_events), orders AS (SELECT 1) SELECT * FROM customers, orders';",
    ].join('\n'),
    'modules/finance/server/base/pairs.ts': 'export const active = (o: string) => `EXISTS(SELECT 1 FROM fin_vouchers v WHERE v.id=${o}.id)`;',
    'modules/sales/server/own.ts': "export const own = 'SELECT id FROM customers';",
  };
  const env: CheckEnv = { readFile: (f) => files[f] };
  const site = (expr: string) => {
    const names = 'openItems, lines, foreign, picked, joined, filtered, named';
    const imports = `import { ${names} } from '../parties/shared.js';\nimport { own } from '../../../sales/server/own.js';`;
    const code = `${imports}\nfunction q(db: DatabaseSync, input: string) { db.prepare(\`SELECT * FROM (\${${expr}})\`); }`;
    return whats('modules/finance/server/cash/bank.ts', code, env);
  };
  const unproven = (name: string) => [`表名拼出来（拼进来的是 ${name}）`];
  assert.deepEqual(site('openItems'), []);
  assert.deepEqual(site("lines('e.snapshot')"), []);
  assert.deepEqual(site("filtered('1')"), []);
  assert.deepEqual(site('named'), [], '片段自己的 WITH 名字和业务表同名也不算读表');
  // 碰了别人的表：按读别人的表报，同一变体里读两次保留两次计数
  assert.deepEqual(site('foreign'), ['读 customers（客户产品订单）', '读 customers（客户产品订单）']);
  // 别的模块的常量文字当实参传进来：追得到文字，带着整句按读到的表判
  for (const read of ["picked('customers')", 'filtered(own)']) assert.deepEqual(site(read), ['读 customers（客户产品订单）'], read);
  // 有一处拼接算不出来源（不管在不在表名位置），照记表名拼出来
  for (const bad of ['picked(input)', 'joined(input)', 'filtered(input)'])
    assert.deepEqual(site(bad), unproven(bad.split('(')[0]), bad);
  // 别的模块里同样适用；别的模块导入的片段按读到的表判，另记拼进别的模块的片段
  const orders = "import { own } from '../../sales/server/own.js';\ndb.prepare(`SELECT * FROM (${own})`);";
  assert.deepEqual(whats('modules/sales/server/sample.ts', orders.replace("'../../sales/server/own.js'", "'./own.js'"), env), []);
  assert.deepEqual(whats('modules/flow/server/sample.ts', orders, env), ['读 customers（客户产品订单）', '拼进别的模块写的 SQL 片段（own，modules/sales/server/own.ts）']);
});

test('回归：本文件顶层写出来的 const 片段按文字判，里面拼了算不清的照记表名拼出来', () => {
  const site = (declare: string) => whats('modules/finance/server/cash/bank.ts', `${declare}\ndb.prepare('SELECT * FROM (' + part + ') e');`);
  const unproven = ['表名拼出来（拼进来的是 part）'];
  assert.deepEqual(site('const part = `SELECT v.id FROM fin_entries e JOIN fin_vouchers v ON v.id=e.voucher_id`;'), []);
  assert.deepEqual(site("const part = 'customers c';"), ['读 customers（客户产品订单）']);
  // 整句写在常量里：定义处的文字记一条，拼接处按读到的表再记一条（和导入的片段一样）
  assert.deepEqual(site("const part = 'SELECT id FROM customers';"), ['读 customers（客户产品订单）', '读 customers（客户产品订单）']);
  // 反例：常量里拼了算不清的变量
  assert.deepEqual(site('let later = pick();\nconst part = `SELECT id FROM fin_events WHERE ${later}`;'), unproven);
  // 只认 const（顶层的、函数里的都算，能追到定义）、初值是写出来的文字；let、调用结果不认
  assert.deepEqual(site("let part = 'SELECT id FROM fin_events';"), unproven);
  assert.deepEqual(site('const part = build();'), unproven);
  const local = "function q() { const part = 'SELECT id FROM fin_events'; db.prepare(`SELECT * FROM (${part})`); }";
  assert.deepEqual(whats('modules/finance/server/cash/bank.ts', local), []);
});

test('回归：本模块别的文件导入的整句直接交给读库函数，按文字判', () => {
  const files: Record<string, string> = {
    'modules/finance/server/parties/shared.ts': [
      'export const byDate = (id: string) => `SELECT date FROM fin_allocations WHERE obligation_id=${id}`;',
      "export const others = 'SELECT id FROM customers';",
      "export const wipe = 'DELETE FROM fin_events';",
      "export const tune = 'PRAGMA optimize';",
    ].join('\n'),
    'modules/sales/server/own.ts': "export const own = 'SELECT id FROM fin_events';",
  };
  const site = (call: string) => {
    const imports = "import { many } from '../../../core/server/index.js';\nimport { byDate, others, wipe, tune } from '../parties/shared.js';";
    const code = `${imports}\nimport { own } from '../../../sales/server/own.js';\nfunction q(db: DatabaseSync, s: unknown, input: string) { ${call}; }`;
    return whats('modules/finance/server/cash/bank.ts', code, { readFile: (f) => files[f] });
  };
  const foreign = (sql: string) => [`SQL 不是本文件写的（${sql}）`];
  assert.deepEqual(site("many(db, s, byDate('?'))"), []);
  assert.deepEqual(site('many(db, s, others)'), ['读 customers（客户产品订单）']);
  // 算不清、会写库、读不到表、别的模块导入的、不是交给读库函数的，照记不是本文件写的
  assert.deepEqual(site('many(db, s, byDate(input))'), foreign('byDate(input)'));
  assert.deepEqual(site('many(db, s, wipe)'), foreign('wipe'));
  assert.deepEqual(site('many(db, s, tune)'), foreign('tune'));
  assert.deepEqual(site('many(db, s, own)'), foreign('own'));
  assert.deepEqual(site("db.exec(byDate('?'))"), foreign("byDate('?')"));
});
