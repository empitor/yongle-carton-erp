// 读也只由主人（检查名 own-tables）：服务端每个文件的 SQL 只碰本文件终态模块的表，和 module-baseline/own-tables.json 比，只许变小。
// - 拦什么：SQL 里读、写、建（含建索引、建触发器）、删别的终态模块的表（往下读基础的表也拦，建表目录和装配也不例外）；
//   表名位置是拼出来的读写和建表（含 FROM (${relation})）；拼进从别的模块导入的 SQL 片段；交给读写库函数的 SQL 不是本文件写出来的；
//   修好了没跑更新命令把基线改小。
// - 已知边界：非表名位置拼进同文件的片段、算不出来源的参数或动态表达式、来源不是含 FROM/JOIN 的静态 SQL 文字的不在这里报；
//   PRAGMA 参数字符串里的表名不按表拆解。
// - 为什么：重写一个模块只要出口不变，别的模块一个文件都不用动。
// - 被拦了先想什么办法：问表主人模块的出口函数拿数据或改数据；低层要用高层的表，改成调用方传入或高层登记实现。
// - 例外登记在哪：财务自己的只读 SQL 片段在 module-sql.ts 的 financeDynamicReads（逐处证明）；读库入口在 module-own-tables.ts 的
//   foreignSqlExceptions（绑定函数与形参）；存量记在 module-baseline/own-tables.json。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselineProblems } from './module-baseline.js';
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
  const sqlFile = 'server/core/storage/sqlite/sql.ts';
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
});

test('回归：读、写、建（含建索引、建触发器、单引号表名）别的终态模块的表都拦，sqlite_sequence 归基础按主人查', () => {
  assert.deepEqual(check('server/flow/sample.ts', "one(db, row, 'SELECT name FROM customers WHERE id=?', id)"), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 1, what: '读 customers（客户产品订单）' },
  ]);
  assert.deepEqual(check('server/sales/sample.ts', "many(db, row, 'SELECT record_id FROM record_lifecycle WHERE entity=?', e)"), [
    { module: '客户产品订单', file: 'server/sales/sample.ts', line: 1, what: '读 record_lifecycle（基础）' },
  ]);
  assert.deepEqual(check('server/flow/sample.ts', "one(db, row, 'SELECT seq FROM sqlite_sequence WHERE name=?', 'orders')"), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 1, what: '读 sqlite_sequence（基础）' },
  ]);
  assert.deepEqual(check('server/flow/sample.ts', "db.prepare('UPDATE sqlite_sequence SET seq=2 WHERE name=?').run('orders')"), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 1, what: '写 sqlite_sequence（基础）' },
  ]);
  // 表名位置带单引号（读、删、插）
  assert.deepEqual(
    whats('server/flow/sample.ts', 'db.exec("SELECT * FROM \'customers\'; DELETE FROM \'orders\'; INSERT INTO \'products\'(name) VALUES(\'x\')")'),
    ['读 customers（客户产品订单）', '写 orders（客户产品订单）', '写 products（客户产品订单）'],
  );
  // 建表、建索引、建触发器
  assert.deepEqual(check('server/core/schema/tables/sales.ts', "export const s = 'CREATE TABLE orders(id INTEGER PRIMARY KEY) STRICT';"), [
    { module: '基础', file: 'server/core/schema/tables/sales.ts', line: 1, what: '建 orders（客户产品订单）' },
  ]);
  assert.deepEqual(
    whats(
      'server/flow/sample.ts',
      "db.exec('CREATE UNIQUE INDEX IF NOT EXISTS o_num ON main.orders(number); CREATE TRIGGER review_trg AFTER INSERT ON customers BEGIN SELECT 1; END')",
    ),
    ['建 orders（客户产品订单）', '建 customers（客户产品订单）'],
  );
  assert.deepEqual(check('server/app.ts', "one(db, row, 'SELECT id FROM users WHERE id=?', id)"), [
    { module: '装配', file: 'server/app.ts', line: 1, what: '读 users（账号）' },
  ]);
});

test('回归：括号包表与括号内插值、SQL 注释后表名、跨模块 SQL 片段拼接、外部 SQL 与伪造财务同名拼接都拦住', () => {
  assert.deepEqual(whats('server/flow/sample.ts', "many(db, row, 'SELECT * FROM ((customers c, orders o))')"), [
    '读 customers（客户产品订单）',
    '读 orders（客户产品订单）',
  ]);
  assert.deepEqual(check('server/flow/sample.ts', 'many(db, row, `SELECT * FROM (${relation})`)'), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 1, what: '表名拼出来（拼进来的是 relation）' },
  ]);
  assert.deepEqual(whats('server/flow/sample.ts', "many(db, row, 'SELECT id FROM /* 取客户 */ customers')"), [
    '读 customers（客户产品订单）',
  ]);
  assert.deepEqual(check('server/flow/sample.ts', 'many(db, row, `SELECT id\nFROM -- 取客户\ncustomers`)'), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 3, what: '读 customers（客户产品订单）' },
  ]);
  assert.deepEqual(
    whats('server/flow/sample.ts', 'db.exec(\'UPDATE "main"."fin_events" SET status=1; CREATE TABLE main.`orders`(id INT)\')'),
    ['写 fin_events（财务）', '建 orders（客户产品订单）'],
  );
  assert.deepEqual(
    check('server/flow/sample.ts', "import { readOrders } from './sql.js';\ndb.prepare(readOrders()).all();"),
    [{ module: '单据流转', file: 'server/flow/sample.ts', line: 2, what: 'SQL 不是本文件写的（readOrders()）' }],
  );
  // 跨模块导入写出来的 SQL 子查询片段（含经出口 index.ts 重导出）并拼进 WHERE id IN 后面
  const virtualFiles: Record<string, string> = {
    'server/sales/index.ts': "export { scope } from './scope.js';\nexport const plain = 'active';",
    'server/sales/scope.ts': "export const scope = '(SELECT id FROM customers)';",
  };
  const env: CheckEnv = { readFile: (f) => virtualFiles[f] };
  assert.deepEqual(
    check(
      'server/flow/sample.ts',
      "import { scope, plain } from '../sales/index.js';\ndb.prepare('SELECT * FROM flow_documents WHERE status=' + plain + ' AND id IN ' + scope).all();",
      env,
    ),
    [{ module: '单据流转', file: 'server/flow/sample.ts', line: 2, what: '拼进别的模块写的 SQL 片段（scope，server/sales/scope.ts）' }],
  );
  // 同模块内部导入的片段不误报跨模块片段
  assert.deepEqual(
    check(
      'server/orders/sample.ts',
      "import { scope } from '../sales/index.js';\ndb.prepare('SELECT * FROM orders WHERE customer_id IN ' + scope).all();",
      env,
    ),
    [],
  );
  // 财务登记文件里若把同名变量改成业务表字面量或失去 FinanceIdTable 约束，证明失败照拦
  assert.deepEqual(
    whats('server/finance/base/query.ts', 'const table = "customers"; db.prepare(`SELECT * FROM ${table}`).all();'),
    ['表名拼出来（拼进来的是 table）'],
  );
  assert.deepEqual(
    whats('server/finance/parties/deposits-interest.ts', 'const effectiveInterest = "customers"; db.prepare(`SELECT * FROM ${effectiveInterest}`).all();'),
    ['表名拼出来（拼进来的是 effectiveInterest）'],
  );
});

test('回归：同一个 WITH 先收齐全部名字（后声明 CTE 不误报），跨语句与外层不泄漏，表情不偏行号', () => {
  // 同一个 WITH 里前项引用后声明的同名 CTE 不误报
  assert.deepEqual(
    check(
      'server/flow/sample.ts',
      "db.exec('WITH other AS (SELECT id FROM customers), customers AS (SELECT 1 AS id) SELECT * FROM other')",
    ),
    [],
  );
  // 下一条语句里的同名表不是前一条的 CTE
  assert.deepEqual(
    check('server/flow/sample.ts', 'db.exec(`WITH customers AS (SELECT 1 AS id) SELECT id FROM customers;\nSELECT id FROM customers;`)'),
    [{ module: '单据流转', file: 'server/flow/sample.ts', line: 2, what: '读 customers（客户产品订单）' }],
  );
  // 子查询里的 CTE 不外泄到外层
  assert.deepEqual(
    whats(
      'server/flow/sample.ts',
      "db.exec('SELECT id FROM customers WHERE EXISTS (WITH customers AS (SELECT 1 AS id) SELECT id FROM customers)')",
    ),
    ['读 customers（客户产品订单）'],
  );
  // 引号里放多个表情（UTF-16 代理对）后，同一行和下一行的表名行号都不偏移
  const emojis = '🙂'.repeat(15);
  assert.deepEqual(check('server/flow/sample.ts', `db.exec(\`SELECT '${emojis}' FROM customers\nWHERE id = 1\`)`), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 1, what: '读 customers（客户产品订单）' },
  ]);
  assert.deepEqual(check('server/flow/sample.ts', 'db.exec(`SELECT \'🙂\'\nFROM customers`)'), [
    { module: '单据流转', file: 'server/flow/sample.ts', line: 2, what: '读 customers（客户产品订单）' },
  ]);
});

test('回归：自己的表、SQLite 只读伪表（仅读放过、写照拦）、注释与值字符串、通过证明的财务拼接不误报', () => {
  const financeQueryOk = [
    'type FinanceIdTable = `fin_${string}`;',
    'export function row(db: DatabaseSync, table: FinanceIdTable) { return db.prepare(`SELECT * FROM ${table} WHERE id=?`); }',
  ].join('\n');
  const financeFragOk = [
    "const effectiveInterest = 'fin_interest i JOIN fin_vouchers iv ON iv.id=i.voucher_id';",
    'db.prepare(`SELECT * FROM ${effectiveInterest}`).all();',
  ].join('\n');
  const allowed: [file: string, code: string][] = [
    ['server/sales/sample.ts', "db.exec('CREATE TABLE orders(id INT); CREATE INDEX o_idx ON orders(id); INSERT INTO customers(name) VALUES(?)')"],
    ['server/sales/sample.ts', "many(db, r, \"SELECT * FROM orders WHERE status='customers'\")"],
    ['server/core/schema/upgrade.ts', "one(db, r, 'SELECT seq FROM sqlite_sequence'); db.prepare('UPDATE sqlite_sequence SET seq=1').run()"],
    ['server/sales/sample.ts', "many(db, r, 'SELECT name FROM sqlite_master UNION ALL SELECT name FROM sqlite_schema')"],
    ['server/sales/sample.ts', "many(db, r, 'SELECT name FROM pragma_table_info(?)', 'orders')"],
    ['server/sales/sample.ts', "many(db, r, 'SELECT o.id FROM orders o, json_each(?) j, json_tree(?) t WHERE o.id=j.value', ids, tree)"],
    ['server/sales/sample.ts', "many(db, r, 'WITH RECURSIVE customers(id) AS (VALUES(1) UNION ALL SELECT id+1 FROM customers WHERE id<2) SELECT * FROM customers')"],
    ['server/sales/sample.ts', "db.exec('-- SELECT * FROM fin_events\\n/* UPDATE customers SET name=1 */ SELECT id FROM orders')"],
    ['server/sales/sample.ts', "many(db, r, 'SELECT id FROM orders' + (cond ? ' WHERE id=?' : ''), id)"],
    ['server/finance/base/query.ts', financeQueryOk],
    ['server/finance/parties/deposits-interest.ts', financeFragOk],
  ];
  for (const [file, code] of allowed) assert.deepEqual(check(file, code), [], `${file}: ${code}`);
  assert.deepEqual(whats('server/sales/sample.ts', "db.exec('UPDATE sqlite_master SET sql=null; DELETE FROM sqlite_schema')"), [
    '写 sqlite_master（SQLite）',
    '写 sqlite_schema（SQLite）',
  ]);
  assert.deepEqual(
    whats('server/sales/sample.ts', "many(db, r, 'WITH fin_events AS (SELECT id FROM orders) SELECT * FROM main.fin_events')"),
    ['读 fin_events（财务）'],
  );
});
