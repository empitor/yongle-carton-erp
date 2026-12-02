// 按业务库的建表登记、各配置库规格生成各模块的 schema/rows.ts，读库时用它校验。
// 生成命令 npm run schema:dump；modules/core/tests/schema-evolution.test.ts 核对生成结果。
// 表按建表先后，列按定义先后，配置库按中文名排；换行统一为 LF。
import { mkdirSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { Store, openVersionedSqlite, registeredVersionedSqlite, registries } from '../modules/core/server/index.js';
import '../server/database.js';
import { modules } from '../tests/checks/module-map.js';

/** 行结构文件相对这个目录，每个表只在自己的主人模块生成一次。 */
export const ROWS_DIRECTORY = fileURLToPath(new URL('../', import.meta.url));
const HEADER =
  '// 由 scripts/schema-rows.ts 按建表生成（npm run schema:dump），不要手改；modules/core/tests/schema-evolution.test.ts 核对它和建表一致。';

const columnInfo = z.object({ name: z.string(), type: z.string(), notnull: z.number(), pk: z.number(), hidden: z.number() });
/** 声明的列类型 → zod 结构 */
const zodTypes = new Map([
  ['INTEGER', 'z.number()'],
  ['REAL', 'z.number()'],
  ['TEXT', 'z.string()'],
  ['BLOB', 'z.instanceof(Uint8Array)'],
]);
const ident = (name: string) => (/^[a-z_][a-z0-9_]*$/i.test(name) ? name : '"' + name.replaceAll('"', '""') + '"');
const key = (name: string) => (/^[a-z_$][a-z0-9_$]*$/i.test(name) ? name : JSON.stringify(name));
const tableNames = (db: DatabaseSync) =>
  db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY rowid")
    .all()
    .map((row) => z.string().parse(row.name));

/** 一张表的行结构（几行代码）。虚拟表的隐藏列不要，生成列要（查得出来） */
function tableSchema(db: DatabaseSync, table: string) {
  const columns = z
    .array(columnInfo)
    .parse(db.prepare('PRAGMA table_xinfo(' + ident(table) + ')').all())
    .filter((column) => column.hidden !== 1);
  const lines = [`  ${key(table)}: z.object({`];
  for (const column of columns) {
    const type = zodTypes.get(column.type.toUpperCase());
    if (!type)
      throw new Error(
        `表 ${table} 的列 ${column.name} 声明的类型是“${column.type}”，生成不了行结构：列类型要写成 INTEGER、REAL、TEXT 或 BLOB`,
      );
    lines.push(`    ${key(column.name)}: ${type}${column.notnull || column.pk ? '' : '.nullable()'},`);
  }
  lines.push('  }),');
  return lines;
}

type Section = { comment: string; db: DatabaseSync; tables: string[] };
/** 一份行结构文件的全文。seen 记已经生成过的表名，重名就报错（行结构按表名取） */
function rowFile(owner: string, sections: Section[], seen: Set<string>) {
  const out = [
    HEADER,
    '// 类型按声明的列类型：INTEGER、REAL 是 number，TEXT 是 string，BLOB 是 Uint8Array；NOT NULL 和主键以外的列可空。',
    "import { z } from 'zod';",
    '',
    `/** ${owner}：一张表一个行结构 */`,
    'export const rows = {',
  ];
  for (const section of sections) {
    out.push(`  // ${section.comment}`);
    for (const table of section.tables) {
      if (seen.has(table)) throw new Error(`表名 ${table} 重复了（两个库里各有一张），行结构按表名取，要改名`);
      seen.add(table);
      out.push(...tableSchema(section.db, table));
    }
  }
  out.push('};');
  if (owner === '客户产品订单' || owner === '采购库存')
    out.push('export type Rows = { [K in keyof typeof rows]: z.infer<(typeof rows)[K]> };');
  out.push('');
  return out.join('\n');
}

type Sections = Map<string, Section[]>;
function appendSection(sections: Sections, owner: string, section: Section) {
  const found = sections.get(owner);
  if (found) found.push(section);
  else sections.set(owner, [section]);
}

function schemaPath(owner: string) {
  const home = modules.find((module) => module.name === owner)?.paths.find((path) => path.endsWith('/schema/'));
  if (!home) throw new Error(`没有找到 ${owner} 的服务端模块目录`);
  return home + 'rows.ts';
}

/** 生成全部行结构文件。表名取自 SQLite，主人取自登记。 */
export function rowSchemaFiles() {
  const seen = new Set<string>();
  const byOwner: Sections = new Map();
  const store = new Store(':memory:');
  const business = store.db;
  const configs: DatabaseSync[] = [];
  try {
    const registered = registries.schemaDefinitions.groups().map((group) => {
      const tables = Object.keys(group.tables);
      appendSection(byOwner, group.owner, { comment: group.name, db: business, tables });
      return tables;
    }).flat();
    if (JSON.stringify(registered) !== JSON.stringify(tableNames(business)))
      throw new Error('业务库实际建表的名称或顺序与登记不一致。');
    const configSpecs = registeredVersionedSqlite().sort((a, b) => a.spec.label < b.spec.label ? -1 : 1);
    for (const { owner, spec } of configSpecs) {
      const db = openVersionedSqlite(':memory:', spec);
      configs.push(db);
      appendSection(byOwner, owner, { comment: spec.label, db, tables: tableNames(db) });
    }
    return [...byOwner].map(([owner, sections]) => ({ path: schemaPath(owner), text: rowFile(owner, sections, seen) }));
  } finally {
    store.close();
    for (const db of configs) db.close();
  }
}

/** 把行结构写入表主人模块的 schema/。 */
export function writeRowSchemas() {
  const files = rowSchemaFiles();
  for (const file of files) {
    const target = join(ROWS_DIRECTORY, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.text);
  }
  return files.map((file) => file.path).join('、');
}
