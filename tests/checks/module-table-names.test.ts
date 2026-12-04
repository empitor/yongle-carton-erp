// 防止跨模块按表名和列名操作删除图、维护映射和添加外键。存量只许减少，例外写理由并且要命中。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { baselineProblems, followupBaseline } from './module-baseline.js';
import { projectTableNames, tableNameExceptions, tableNameViolations } from './module-table-names.js';

test('跨模块写死表名和列名的存量只许减少', async () => {
  const { entries, stale } = await projectTableNames();
  assert.deepEqual(stale, [], '删掉已经没有命中的表名例外');
  assert.deepEqual(tableNameExceptions.filter(({ why }) => !why.trim()), [], '表名例外须写明理由');
  assert.deepEqual(baselineProblems(followupBaseline.tableNames, entries), []);
});

test('回归：删除图、键名、表.列均被拦，自己的表和注释不计', () => {
  const file = 'modules/flow/server/sample.ts';
  const text = [
    "g.rows('stock_movements'); g.patch(`stock_movements`, row, { source_id: null });",
    'const tableLabels = { order_batches: "订货单", flow_documents: "单据" };',
    'const column = "stock_items.id"; // customers',
    'const note = "这条消息提到 orders 表";',
    'const routeLabels = { orders: "订单" };',
  ].join('\n');
  assert.deepEqual(tableNameViolations(file, text).map(({ line, what }) => [line, what]), [
    [1, '表名或列名 stock_movements（采购库存）'],
    [1, '表名或列名 stock_movements（采购库存）'],
    [2, '表名或列名 order_batches（采购库存）'],
    [3, '表名或列名 stock_items.id（采购库存）'],
  ]);
});

test('回归：删除图用方括号、局部常量或拼起来的表名也受检查', () => {
  const file = 'modules/flow/server/sample.ts';
  const text = [
    "const other = 'stock_movements';",
    'const alias = other;',
    "g['rows']('stock_movements');",
    'g.rows(alias);',
    "g.rows('stock_' + 'movements');",
    "function sameName(alias = 'flow_documents') { g.rows(alias); }",
  ].join('\n');
  assert.deepEqual(tableNameViolations(file, text).map(({ line }) => line), [3, 4, 5]);
  assert.equal(tableNameViolations(file, "g.rows('stock_' + 'movements');").length, 1);
});

test('回归：schema 的外键找到表、列及所在行，SQL 注释和本模块外键不计', () => {
  const file = 'modules/operations/schema/sample.ts';
  const text = [
    'const sql = `CREATE TABLE order_batches (',
    ' id INTEGER PRIMARY KEY, -- REFERENCES orders(id)',
    ' export_id INTEGER REFERENCES "document_exports" ("id"),',
    ' stock_id INTEGER REFERENCES stock_items(id),',
    ' order_id INTEGER REFERENCES orders,',
    ' CHECK (export_id <> \'REFERENCES users(id)\')',
    ');`;',
  ].join('\n');
  assert.deepEqual(tableNameViolations(file, text), [
    { file, module: '采购库存', line: 3, what: '表名或列名 document_exports.id（单据导出）' },
    { file, module: '采购库存', line: 5, what: '表名或列名 orders（客户产品订单）' },
  ]);
});

test('回归：外键插值的静态表名要从实际表主人的结构出口取得', () => {
  const file = 'modules/documents/schema/sample.ts';
  const sql = 'const sql = `CREATE TABLE document_export_order_batches (batch_id INTEGER REFERENCES ${ref});`;';
  const imported = "import { ref } from '../../operations/schema/index.js';\n" + sql;
  const facts = (value: string) => (path: string) => new Map([
    ['modules/operations/schema/index.ts', "export { ref } from './reference.js';"],
    ['modules/operations/schema/reference.ts', `export const ref = '${value}';`],
  ]).get(path);
  assert.deepEqual(tableNameViolations(file, imported, facts('order_batches(id)')), []);
  assert.deepEqual(tableNameViolations(file, imported, facts('orders(id)')).map(({ what }) => what), [
    '表名或列名 orders.id（客户产品订单）',
  ]);
  assert.deepEqual(tableNameViolations(file, "const ref = 'order_batches(id)';\n" + sql).map(({ what }) => what), [
    '表名或列名 order_batches.id（采购库存）',
  ]);
  assert.match(tableNameViolations(file, 'const ref = fromSettings();\n' + sql)[0].what, /无法核对外键目标/);
});

test('回归：ALTER TABLE 和拆出来的 REFERENCES 片段也受表归属检查', () => {
  const file = 'modules/documents/schema/sample.ts';
  const text = [
    'const alter = `ALTER TABLE document_export_order_batches ADD COLUMN batch_id INTEGER REFERENCES order_batches(id)`;',
    "const clause = 'REFERENCES order_batches(id)';",
    'const ddl = `CREATE TABLE document_export_order_batches (batch_id INTEGER ${clause})`;',
  ].join('\n');
  assert.deepEqual(tableNameViolations(file, text).map(({ line, what }) => [line, what]), [
    [1, '表名或列名 order_batches.id（采购库存）'],
    [2, '表名或列名 order_batches.id（采购库存）'],
  ]);
});

test('回归：拼接出来的外键关键字仍受表归属检查', () => {
  const file = 'modules/flow/schema/sample.ts';
  assert.deepEqual(tableNameViolations(file, "const ref = 'REFER' + 'ENCES stock_items(id)';"), [
    { file, module: '单据流转', line: 1, what: '表名或列名 stock_items.id（采购库存）' },
  ]);
});

test('回归：外键只认可表主人的公开静态属性，拒绝本地声明或别的模块转填', () => {
  const file = 'modules/documents/schema/sample.ts';
  const sql = 'const sql = `CREATE TABLE document_export_order_batches (batch_id INTEGER REFERENCES ${refs.batch});`;';
  const imported = "import { refs } from '../../operations/schema/index.js';\n" + sql;
  const read = (schema: string) => (path: string) => new Map([
    ['modules/operations/schema/index.ts', "export { refs } from './reference.js';"],
    ['modules/operations/schema/reference.ts', schema],
  ]).get(path);
  assert.deepEqual(tableNameViolations(file, imported, read("export const refs = { batch: 'order_batches(id)' } as const;")), []);
  assert.deepEqual(tableNameViolations(file, imported, read("export const refs = { batch: 'orders(id)' } as const;"))
    .map(({ what }) => what), ['表名或列名 orders.id（客户产品订单）']);
  const local = "const refs = { batch: 'order_batches(id)' } as const;\n" + sql;
  assert.deepEqual(tableNameViolations(file, local).map(({ what }) => what), ['表名或列名 order_batches.id（采购库存）']);
});
