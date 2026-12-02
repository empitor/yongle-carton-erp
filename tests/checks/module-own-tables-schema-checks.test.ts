// 共用 CHECK 只在建表时展开可静态证明的列名，展开后照常查表的主人。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ownTableViolations } from './module-own-tables.js';
import { sqlFacts } from './module-sql.js';

const checksFile = 'modules/core/schema/checks.ts';
const toolsFile = 'modules/core/schema/tools.ts';
const schemaFile = 'modules/sales/schema/fictional-proof.ts';
const exportedChecks = [
  'export const isDate = (column: string) => `date(${column}) IS ${column}`;',
  'export const isDateOrNull = (column: string) => `${column} IS NULL OR (${isDate(column)})`;',
].join('\n');
const consumerImports = [
  "import { schemaTools } from '../../core/server/index.js';",
  'const { isDateOrNull: dateCheck } = schemaTools;',
].join('\n');
const create = (column: string) => 'db.exec(`CREATE TABLE orders(date TEXT CHECK(${dateCheck(' + column + ')}))`);';

function findings(code: string, extra: Record<string, string> = {}, file = schemaFile) {
  const virtual: Record<string, string> = {
    'modules/core/server/index.ts': "export { schemaTools } from '../schema/tools.js';",
    [toolsFile]: "import { isDateOrNull } from './checks.js'; export const schemaTools = Object.freeze({ isDateOrNull });",
    [checksFile]: exportedChecks,
    ...extra,
  };
  return ownTableViolations(file, sqlFacts(file, code), { readFile: (path) => virtual[path] })
    .map(({ what }) => what);
}

test('共用 CHECK 展开冻结出口的实际定义和嵌套函数，接受静态列名', () => {
  assert.deepEqual(findings(consumerImports + "\nconst col = 'order_date';\n" + create('col')), []);
});

test('共用 CHECK 不放过运行时的列名、带 SQL 标点的列名和建表范围外的调用', () => {
  assert.match(findings(consumerImports + '\n' + create('nextColumn()')).join('\n'), /SQL 不是本文件写的/);
  assert.match(findings(consumerImports + '\n' + create("'date); SELECT 1 FROM suppliers'")).join('\n'), /SQL 不是本文件写的/);
  assert.match(findings(consumerImports + '\n' + create("'date'"), {}, 'modules/sales/server/fictional-proof.ts').join('\n'), /SQL 不是本文件写的/);
  assert.match(findings(consumerImports + "\ndb.exec(`SELECT ${dateCheck('date')}`);").join('\n'), /SQL 不是本文件写的/);
});

test('共用 CHECK 不接受同名假出口、可改写的对象和被改写或遮蔽的绑定', () => {
  const code = consumerImports + '\n' + create("'date'");
  const lookalike = 'modules/core/schema/lookalike.ts';
  const spoofed = {
    [toolsFile]: "import { isDateOrNull } from './lookalike.js'; export const schemaTools = Object.freeze({ isDateOrNull });",
    [lookalike]: 'export const isDateOrNull = () => \'1\';',
  };
  assert.match(findings(code, spoofed).join('\n'), /SQL 不是本文件写的/);
  assert.match(findings(code, {
    [toolsFile]: "import { isDateOrNull } from './checks.js'; export const schemaTools = { isDateOrNull };",
  }).join('\n'), /SQL 不是本文件写的/);
  assert.match(findings(consumerImports + '\nschemaTools.isDateOrNull = makeCheck();\n' + create("'date'")).join('\n'), /SQL 不是本文件写的/);
  assert.match(findings(consumerImports + "\nfunction load(dateCheck: (value: string) => string) {" + create("'date'") + '}').join('\n'), /SQL 不是本文件写的/);
});

test('展开后的 CHECK 和同一批建表语句仍会报跨模块的读写和建表', () => {
  const routed = findings(consumerImports + '\n' + create("'date'"), {
    [checksFile]: 'export const isDateOrNull = (column: string) => `${column} IN (SELECT id FROM suppliers)`;',
  });
  assert.deepEqual(routed, ['读 suppliers（采购库存）']);
  const batch = "db.exec(`CREATE TABLE orders(date TEXT CHECK(${dateCheck('date')})); " +
    'DELETE FROM suppliers; CREATE TABLE stock_items(id INTEGER)`);';
  assert.deepEqual(findings(consumerImports + '\n' + batch), ['写 suppliers（采购库存）', '建 stock_items（采购库存）']);
});
