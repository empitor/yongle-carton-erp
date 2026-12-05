// 测试里的 SQL 只碰自己的表（检查名 test-own-tables）。判定在 test-own-tables.ts，例外在 test-own-tables-exceptions.ts。
// - 拦什么：模块测试（modules/<模块>/tests/，含主人夹具）SQL 里读、写、建（含在表上建触发器，算写）的表终态主人不是本模块；
//   tests/ 下（跨模块测试和 tests/support/ 的共用准备代码，含 release/、serial/）读、写、建任何登记过主人的表。表名位置是拼进来的：
//   拼的是外层函数没改过的形参、类型写成表名字面量联合（主人夹具几张表共用一个函数的写法）的，按联合里每张表判；别的证明不了碰
//   谁的表，模块测试和 tests/ 都报。建表语句定位不到行号的记第 0 行照报。
//   表的主人取 module-map.ts 的 tableOwner(…, 'final')，SQL 照 module-sql.ts 的 sqlFacts 解析（和服务端的 own-tables 同一套认法）。
//   写在对象字面量属性值位置的文字（f.setReply({ sql: 'DROP TABLE orders' })、args: { sql: … }）是喂给模型替身、校验函数的
//   输入，测试不执行它，不算；同一行同一张表另有不在属性值位置的 SQL 照报。
// - 为什么：表结构一改，直接写 SQL 的测试到处跟着改；测试经表主人的出口或主人夹具拿数据，重写一个模块只改它自己的测试和夹具。
// - 被拦了先想什么办法：先找表主人模块 server/index.ts、shared/index.ts 的出口；没有就把这句 SQL 搬进表主人模块
//   modules/<主人>/tests/ 的主人夹具，起按意思的名字（表名写死在夹具里，不收 SQL 字符串）；tests/ 下的测试只经出口或主人夹具。
//   断言的列、行、值不变。“失败后整库不变”用 modules/core/tests/core-support-fixture.ts 的 databaseSnapshot。
// - 例外登记在哪：test-own-tables-exceptions.ts 的 testSqlExceptions，按“文件 + 允许的表（可限读、写、建）”登记，只收标准认的
//   几类（基础的建表升级、快照、备份、SQL 入口测试；tests/ 下删除、初始化、维护、备份恢复、发布后核对整库的；直接测建表约束的），
//   每条写为什么。登记的文件里碰别的表照报；登记了却用不上的表、文件不在或不扫、同一份登记两次都算失败。
// - 已知边界：登记过的文件里，对登记过的表再加别的 SQL 不报；字面量联合只认本文件写的联合和起名的联合（别的文件导入的类型、
//   keyof、数组遍历出来的表名证明不了，照报）；把真要执行的 SQL 写成对象属性值再取出来执行的认不出；没有 SELECT … FROM、INSERT INTO、
//   UPDATE … SET、DELETE FROM、CREATE/ALTER/DROP TABLE 这类写法的文件不解析（只交 FROM 片段给别的函数拼的认不出）；
//   把表名或关键字拆开拼、用转义写的认不出；不扫 tests/fixtures/（测试数据）和 tests/checks/（结构检查里的 SQL 是样例文字）。
// - 速度：先按文字粗筛再解析，按目录分批、每批最多 30 份，每批一条测试（单条上限 1 秒）。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SPLICED, testSqlExceptions, type TestSqlException } from './test-own-tables-exceptions.js';
import { checkTestFiles, groupByDir, scannedTestFiles, testFileFindings, unknownRegistrations } from './test-own-tables.js';

const whats = (file: string, text: string) => testFileFindings(file, text).map((f) => `${f.line} ${f.what}`);
const flowTest = 'modules/flow/tests/sample.test.ts';

test('样例：模块测试用 SQL 碰本模块的表不报，碰别家的报（读、写、建）', () => {
  assert.deepEqual(whats(flowTest, "db.prepare('SELECT * FROM flow_documents JOIN flow_refs ON 1').all();"), []);
  assert.deepEqual(
    whats(
      flowTest,
      [
        "db.prepare('SELECT id FROM flow_documents d JOIN customers c ON c.id=d.customer_id').all();",
        "count(db, 'select count(*) from business_audit');",
        "db.exec('INSERT INTO stock_movements(id) VALUES(1); UPDATE orders SET status=1');",
        "db.exec('CREATE TABLE fin_probe(id INTEGER)');",
      ].join('\n'),
    ),
    ['1 读 customers（客户产品订单）', '2 读 business_audit（基础）', '3 写 orders（客户产品订单）', '3 写 stock_movements（采购库存）', '4 建 fin_probe（财务）'],
  );
  // 在别家的表上建触发器算写；在本模块的表上建不报
  assert.deepEqual(
    whats(flowTest, "db.exec(\"CREATE TRIGGER t1 BEFORE INSERT ON stock_movements BEGIN SELECT RAISE(ABORT,'x'); END\");"),
    ['1 写 stock_movements（采购库存，建触发器）'],
  );
  assert.deepEqual(whats(flowTest, "db.exec('CREATE TRIGGER t2 BEFORE UPDATE ON flow_documents BEGIN SELECT 1; END');"), []);
  // 建表拆成几段写：照报；表名是拼进来的：报“建的表名拼出来”
  assert.deepEqual(whats(flowTest, "db.exec(\n  'CREATE TABLE ' +\n    'orders(id INT)',\n);"), ['2 建 orders（客户产品订单）']);
  assert.deepEqual(whats(flowTest, "const name = pick();\ndb.exec('CREATE TABLE IF NOT EXISTS ' + name + '(id INT)');"), [
    '2 建的表名拼出来（拼进来的是 name）',
  ]);
});

test('样例：表名拼进来的模块测试也报；形参类型是表名字面量联合的按联合里的表判', () => {
  const ops = 'modules/operations/tests/fixture.ts';
  // 字面量联合（直接写、起名）都是本模块的表：不报
  assert.deepEqual(
    whats(ops, [
      "type Copied = 'stock_items' | 'stock_movements';",
      "function read(table: 'stock_items' | 'purchases', id: number) { return db.prepare('SELECT * FROM ' + table + ' WHERE id=?').get(id); }",
      'function copy(table: Copied) { db.prepare(`INSERT INTO ${table}(a) SELECT a FROM ${table}`).run(); }',
      "function make(table: Copied) { db.exec('CREATE TABLE IF NOT EXISTS ' + table + '(id INT)'); }",
    ].join('\n')),
    [],
  );
  // 联合里有别家的表：按那张表报
  assert.deepEqual(whats(ops, "const n = (table: 'stock_items' | 'orders') => count(db, 'SELECT COUNT(*) FROM ' + table);"), [
    '1 读 orders（客户产品订单）',
  ]);
  // 形参是 string、改过值、外面的变量、数组遍历：证明不了，照报
  assert.deepEqual(
    whats(ops, [
      "const a = (table: string) => db.prepare('SELECT * FROM ' + table).all();",
      "function b(table: 'stock_items') { table = other; db.prepare('SELECT * FROM ' + table).all(); }",
      "for (const t of names) db.prepare('SELECT * FROM \"' + t + '\"').all();",
      "db.prepare('DELETE FROM ' + pick()).run();",
    ].join('\n')),
    ['1 表名拼出来（拼进来的是 table）', '2 表名拼出来（拼进来的是 table）', '3 表名拼出来（拼进来的是 t）', '4 表名拼出来（拼进来的是 pick）', '4 写的表名拼出来'],
  );
});

test('样例：tests/ 下碰任何登记过主人的表都报，表名拼进来的也报；没登记主人的、不是 SQL 的不报', () => {
  assert.deepEqual(whats('tests/business/sample.test.ts', "one(db, row, 'SELECT * FROM flow_documents WHERE id=?', id);"), [
    '1 读 flow_documents（单据流转）',
  ]);
  // DELETE FROM 照 module-sql.ts 的认法既算读也算写
  assert.deepEqual(whats('tests/support/sample-fixture.ts', 'db.prepare(`DELETE FROM sqlite_sequence`).run();'), [
    '1 读 sqlite_sequence（基础）',
    '1 写 sqlite_sequence（基础）',
  ]);
  assert.deepEqual(whats('tests/release/sample.test.ts', "for (const t of list) db.prepare('SELECT * FROM ' + t).all();"), [
    '1 表名拼出来（拼进来的是 t）',
  ]);
  assert.deepEqual(whats('tests/business/sample.test.ts', "db.prepare('SELECT name FROM sqlite_master WHERE type=?').all('table');"), []);
  assert.deepEqual(whats('tests/business/sample.test.ts', "test('orders 页能删除', () => api.delete('/orders/1'));"), []);
});

test('样例：喂给替身的对象属性值不算；同样的文字交给读写库、存进变量、同一行另有真 SQL 照报', () => {
  const feed = [
    "f.setReply({ ...form, sql: 'DROP TABLE orders' });",
    "f.replies.push({ toolCalls: [{ name: 'execute_sql', args: { sql: 'DELETE FROM products' } }] });",
    "assert.throws(() => edit({ operations: [{ op: 'sql', sql: ('UPDATE orders SET x=1') as string }] }));",
  ];
  assert.deepEqual(whats('modules/import/tests/sample.test.ts', feed.join('\n')), []);
  assert.deepEqual(whats('tests/assistant/sample.test.ts', feed.join('\n')), []);
  const run = [
    "db.exec('DROP TABLE orders');",
    "const sql = 'DELETE FROM products'; db.exec(sql);",
    "db.exec('DELETE FROM orders'); f.setReply({ sql: 'DELETE FROM orders' });",
  ];
  // DROP TABLE 照 module-sql.ts 只记写；DELETE FROM 读写都记
  assert.deepEqual(whats('modules/import/tests/sample.test.ts', run.join('\n')), [
    '1 写 orders（客户产品订单）',
    '2 读 products（客户产品订单）',
    '2 写 products（客户产品订单）',
    '3 读 orders（客户产品订单）',
    '3 写 orders（客户产品订单）',
  ]);
});

test('样例：例外按文件 + 允许的表放过；别的表照报，用不上的表、文件不在、登记两次、没写表都报', () => {
  const texts: Record<string, string> = {
    'tests/business/a.test.ts': "count(db, 'SELECT COUNT(*) FROM orders');",
    'tests/business/b.test.ts': [
      "count(db, 'SELECT COUNT(*) FROM orders');",
      "db.exec('UPDATE customers SET name=1');",
      "for (const t of names) db.prepare('SELECT * FROM ' + t).all();",
      "count(db, 'SELECT COUNT(*) FROM customers');",
    ].join('\n'),
    'tests/business/c.test.ts': 'assert.equal(sales(store).orders().length, 1); // DELETE FROM 写在注释里',
  };
  const exceptions: TestSqlException[] = [
    { file: 'tests/business/b.test.ts', kind: '整库核对', tables: ['orders', '写 customers', '读 ' + SPLICED, 'products'], why: '样例' },
    { file: 'tests/business/c.test.ts', kind: '整库核对', tables: ['orders'], why: '样例：已改走出口' },
  ];
  const result = checkTestFiles(Object.keys(texts), { read: (f) => texts[f], exceptions });
  assert.deepEqual(result.violations, [
    'tests/business/a.test.ts:1 读 orders（客户产品订单）',
    'tests/business/b.test.ts:4 读 customers（客户产品订单）',
  ]);
  assert.deepEqual(result.stale, [
    'tests/business/b.test.ts：testSqlExceptions 登记的 products 已经用不上，从这条的 tables 删掉（全删光就删整条）',
    'tests/business/c.test.ts：testSqlExceptions 登记的 orders 已经用不上，从这条的 tables 删掉（全删光就删整条）',
  ]);
  const empty: TestSqlException = { file: 'tests/business/d.test.ts', kind: '整库核对', tables: [], why: '样例' };
  assert.deepEqual(unknownRegistrations(['tests/business/b.test.ts', 'tests/business/d.test.ts'], [...exceptions, exceptions[0], empty]), [
    'tests/business/c.test.ts：登记了但不在扫的测试文件里，删掉或改成新路径',
    'tests/business/b.test.ts：testSqlExceptions 登记了两次',
    'tests/business/d.test.ts：没写放过哪些表或为什么',
  ]);
});

const scanned = scannedTestFiles();

test('testSqlExceptions 登记的文件都在扫的范围里，每份只登记一次，都写了表和为什么', () => {
  assert.deepEqual(unknownRegistrations(scanned), []);
  assert.ok(testSqlExceptions.length > 0, '登记表空了：检查文件改名或没读到');
});

for (const [dir, files] of groupByDir(scanned))
  test(`${dir} 下的测试只用 SQL 碰自己的表，登记的例外没有过期`, () => {
    const { violations, stale } = checkTestFiles(files);
    assert.deepEqual(
      violations,
      [],
      '模块测试只用 SQL 碰本模块的表，tests/ 下不直接用 SQL 碰表：别家的数据改走表主人的出口，没有出口就搬进 ' +
        'modules/<主人>/tests/ 的主人夹具（做法见 tests/checks/test-own-tables.test.ts 开头）',
    );
    assert.deepEqual(stale, [], '例外已经用不上了：照提示改 tests/checks/test-own-tables-exceptions.ts');
  });
