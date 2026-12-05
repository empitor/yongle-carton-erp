// 测试里的 SQL 只碰自己的表（检查名 test-own-tables）：判定、粗筛、例外核对。用它的：test-own-tables.test.ts（开头写清拦什么）；
// 例外登记在 test-own-tables-exceptions.ts。
// 扫 tests/ 和 modules/*/tests/ 下的代码文件（含夹具），跳过 tests/fixtures/（测试数据）和 tests/checks/（结构检查里的 SQL 是样例文字）；
// tests/release/、tests/serial/ 照扫：它们也是测试，同样不该直接碰表，发布后核对整库的按例外登记。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { tableOwner, tableOwners, tablePrefixOwners } from './module-map.js';
import { testFiles } from './module-refs.js';
import { sqlFacts, type Facts } from './module-sql.js';
import { spliceIndex, type SqlString } from './module-sql-text.js';
import { testOwner } from './module-test-refs.js';
import { SPLICED, testSqlExceptions, type TestSqlException } from './test-own-tables-exceptions.js';

/** 不扫的目录：测试数据、结构检查 */
const SKIPPED = /^tests\/(?:fixtures|checks)\//;
export const scannedTestFiles = (files: readonly string[] = testFiles) => files.filter((f) => !SKIPPED.test(f));

// ---- 粗筛：没有 SQL 动作或没有登记过的表名的文件不解析（解析一份要几毫秒，全扫超时） ----

const tableNames = [...tableOwners.flatMap((o) => o.tables.split(' ')), 'sqlite_sequence'];
const prefixes = tablePrefixOwners.map((o) => o.prefix);
const TABLE_WORD = new RegExp(`\\b(?:${tableNames.join('|')}|(?:${prefixes.join('|')})\\w+)\\b`, 'i');
/** module-sql.ts 认读、写、建要的那几种写法（大小写都算）；读必有 SELECT … FROM，单独的 FROM 片段不算 */
const SQL_ACTION =
  /\b(?:select\b[\s\S]{0,2000}?\bfrom|(?:insert|replace)\s+(?:or\s+\w+\s+)?into|update\s+(?:or\s+\w+\s+)?[\s\S]{0,200}?\bset|delete\s+from|create\s+(?:temp\w*\s+|unique\s+|virtual\s+)?(?:table|view|index|trigger)|alter\s+table|drop\s+(?:table|view|index|trigger))\b/i;
/** 表名位置是拼进来的（模板 ${…} 或 ' + x） */
const SPLICED_TABLE = /\b(?:from|join|into|update|table|view|exists)\s*["`[]?(?:\$\{|['"`]\s*\+)/i;

/** 可能碰表：有 SQL 动作，且有登记过的表名或拼进来的表名 */
export const mayTouchTables = (text: string) => SQL_ACTION.test(text) && (TABLE_WORD.test(text) || SPLICED_TABLE.test(text));

// ---- 喂给替身的文字：对象字面量的属性值不算测试执行的 SQL ----

/** 写在对象字面量属性值位置的文字（{ sql: 'DROP TABLE orders' }、args: { sql: … }）：是喂给模型替身、校验函数的输入，测试不执行它 */
export function isPropertyValue(node: ts.Expression) {
  let n: ts.Node = node;
  while (ts.isParenthesizedExpression(n.parent) || ts.isAsExpression(n.parent) || ts.isSatisfiesExpression(n.parent)) n = n.parent;
  return ts.isPropertyAssignment(n.parent) && n.parent.initializer === n;
}

const spanOf = (s: SqlString) => ({ from: Math.min(s.line, ...s.lines), to: Math.max(s.line, ...s.lines) });
const mentions = (s: SqlString, table: string) => new RegExp(`\\b${table}\\b`, 'i').test(s.text);

/** 这一行的这张表（table 不给是拼出来的表名）只出现在喂给替身的文字里：不算 */
function onlyInData(facts: Facts, line: number, table?: string) {
  const at = facts.strings.filter((s) => {
    const { from, to } = spanOf(s);
    return from <= line && line <= to && (!table || mentions(s, table));
  });
  return at.length > 0 && at.every((s) => isPropertyValue(s.node));
}

// ---- 拼进来的表名：拼的是形参、形参类型写成表名字面量联合的，按联合里的表判（主人夹具几张表共用一个函数的写法） ----

/** 类型写成字符串字面量（或它们的联合、本文件里起名的这种联合）时的全部值；别的写法证明不了，是 undefined */
function literalUnion(source: ts.SourceFile, type: ts.TypeNode | undefined): string[] | undefined {
  if (!type) return undefined;
  if (ts.isLiteralTypeNode(type)) return ts.isStringLiteral(type.literal) ? [type.literal.text] : undefined;
  if (ts.isUnionTypeNode(type)) {
    const parts = type.types.map((t) => literalUnion(source, t));
    return parts.every((p) => p !== undefined) ? parts.flat() : undefined;
  }
  if (!ts.isTypeReferenceNode(type) || !ts.isIdentifier(type.typeName) || type.typeArguments) return undefined;
  const name = type.typeName.text;
  const alias = source.statements.find((s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === name);
  return alias && !alias.typeParameters ? literalUnion(source, alias.type) : undefined;
}

/** 拼进来的是外层函数的形参（没被重新赋值，见下）且类型是表名字面量联合：交回联合里的表 */
function paramTables(source: ts.SourceFile, node: ts.Expression): string[] | undefined {
  if (!ts.isIdentifier(node)) return undefined;
  for (let n: ts.Node = node.parent; !ts.isSourceFile(n); n = n.parent) {
    if (!ts.isFunctionLike(n)) continue;
    const param = n.parameters.find((p) => ts.isIdentifier(p.name) && p.name.text === node.text);
    if (!param) continue;
    return param.initializer || reassigned(n, node.text) ? undefined : literalUnion(source, param.type);
  }
  return undefined;
}

/** 函数体里给这个名字赋过值（table = …、table += …） */
function reassigned(fn: ts.Node, name: string) {
  let found = false;
  const visit = (n: ts.Node): void => {
    if (
      ts.isBinaryExpression(n) &&
      n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
      n.operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
      ts.isIdentifier(n.left) &&
      n.left.text === name
    )
      found = true;
    ts.forEachChild(n, visit);
  };
  visit(fn);
  return found;
}

/** 表名位置后面跟着拼进来的值：CREATE TABLE/VIEW 是建，FROM/JOIN 是读，INTO/UPDATE/DELETE FROM/ALTER、DROP TABLE 是写 */
const SPLICE_AT =
  /\b(create\s+(?:temp\w*\s+)?(?:table|view)(?:\s+if\s+not\s+exists)?|from|join|into|update(?:\s+or\s+\w+)?|table)\s*["`[]?\u0001/gi;

const spliceVerb = (keyword: string, before: string): Verb =>
  /^create/i.test(keyword) ? '建' : /^(from|join)$/i.test(keyword) && !/delete\s+$/i.test(before) ? '读' : '写';

/** 每处表名拼进来的地方：行号、读写建、拼进来的名字、证明得了的表（证明不了是 undefined）；喂给替身的文字不算 */
function spliceSites(facts: Facts) {
  const out: { line: number; verb: Verb; name: string; tables?: string[] }[] = [];
  for (const s of facts.strings.filter((x) => !isPropertyValue(x.node)))
    for (const m of s.text.matchAll(SPLICE_AT)) {
      const at = s.text.indexOf('\u0001', m.index);
      const i = spliceIndex(s.text, at);
      const verb = spliceVerb(m[1], s.text.slice(0, m.index));
      out.push({ line: s.lines[at] ?? s.line, verb, name: s.splices[i], tables: paramTables(facts.source, s.spliceNodes[i]) });
    }
  return out;
}

// ---- 判定 ----

export type Verb = '读' | '写' | '建';
/** table 是 SPLICED 时表名位置是拼进来的 */
export type Finding = { file: string; line: number; verb: Verb; table: string; what: string };

/**
 * 建表没有行号（module-sql.ts 只给表名）：取第一段不是喂给替身、含 CREATE 和这个表名的 SQL 文字所在行；
 * 只出现在喂给替身的文字里是 undefined（不算）；哪段都对不上（拆成几段拼、表名在拼进来的片段里）记第 0 行，照报不放过。
 */
function createLine(facts: Facts, table: string) {
  const hits = facts.strings.filter((s) => /\bcreate\b/i.test(s.text) && mentions(s, table));
  if (hits.length && hits.every((s) => isPropertyValue(s.node))) return undefined;
  return hits.find((s) => !isPropertyValue(s.node))?.line ?? 0;
}

/**
 * 一份测试文件用 SQL 碰了谁的表。owner 是测试所属的终态模块（modules/<模块>/tests/ 下）；tests/ 下没有主人，
 * 碰任何登记过主人的表都报。表名位置是拼进来的（证明不了碰的是谁的表）一律报，模块测试也一样。
 */
export function testFileFindings(file: string, text: string): Finding[] {
  const owner = testOwner(file);
  if (!mayTouchTables(text)) return [];
  const facts = sqlFacts(file, text);
  const found = new Map<string, Finding>();
  const push = (line: number, verb: Verb, table: string, what: string) => {
    if (onlyInData(facts, line, table === SPLICED ? undefined : table)) return;
    found.set(`${line} ${what}`, { file, line, verb, table, what });
  };
  const judge = (verb: Verb, table: string, line: number, note = '') => {
    const tableOf = tableOwner(table, 'final');
    if (tableOf && tableOf !== owner) push(line, verb, table, `${verb} ${table}（${tableOf}${note}）`);
  };
  for (const r of facts.reads) judge('读', r.table, r.line);
  for (const w of facts.writes) judge('写', w.table, w.line);
  // 触发器挂在别家的表上，等于改了那张表的写入行为（module-table-owners 也按写算）
  for (const t of facts.triggerTargets) judge('写', t.table, t.line, '，建触发器');
  for (const c of facts.creates) {
    const line = createLine(facts, c);
    if (line !== undefined) judge('建', c, line);
  }
  // 表名拼进来的：形参类型是表名字面量联合的按联合里每张表判，别的证明不了照报
  const sites = spliceSites(facts);
  const spliced = (verb: Verb, line: number, what: string, name?: string) => {
    const tables = sites.filter((p) => p.line === line && p.verb === verb && (name === undefined || p.name === name)).map((p) => p.tables);
    if (!tables.length || tables.some((t) => t === undefined)) return push(line, verb, SPLICED, what);
    for (const table of tables.flatMap((t) => t ?? [])) judge(verb, table, line);
  };
  for (const d of facts.dynamicReads) spliced('读', d.line, `表名拼出来（拼进来的是 ${d.splice}）`, d.splice);
  for (const line of facts.dynamicWrites) spliced('写', line, '写的表名拼出来');
  // 建表的表名拼进来的（module-sql.ts 不认，这里补上）
  for (const c of sites.filter((p) => p.verb === '建')) spliced('建', c.line, `建的表名拼出来（拼进来的是 ${c.name}）`, c.name);
  return [...found.values()].sort((a, b) => a.line - b.line || a.what.localeCompare(b.what));
}

// ---- 例外：文件 + 允许的表（可带读、写、建） ----

/** 登记的一项 'customers' 放过这张表的读写建，'读 customers' 只放过读；SPLICED 放过 tests/ 下拼出来的表名 */
const allows = (item: string, f: Finding) => item === f.table || item === `${f.verb} ${f.table}`;

export type CheckEnv = { read?: (file: string) => string; exceptions?: readonly TestSqlException[] };

const show = (f: Finding) => `${f.file}:${f.line} ${f.what}`;

/** 一批测试文件：没登记的违规，和这批文件里登记了却用不上的表（整份不再碰别家的表也算） */
export function checkTestFiles(files: readonly string[], env: CheckEnv = {}) {
  const read = env.read ?? ((f: string) => readFileSync(f, 'utf8'));
  const exceptions = env.exceptions ?? testSqlExceptions;
  const violations: string[] = [];
  const stale: string[] = [];
  for (const file of files) {
    const findings = testFileFindings(file, read(file));
    const allowed = exceptions.find((e) => e.file === file)?.tables ?? [];
    violations.push(...findings.filter((f) => !allowed.some((item) => allows(item, f))).map(show));
    for (const item of allowed.filter((i) => !findings.some((f) => allows(i, f))))
      stale.push(`${file}：testSqlExceptions 登记的 ${item} 已经用不上，从这条的 tables 删掉（全删光就删整条）`);
  }
  return { violations, stale };
}

/** 登记的文件不在扫的范围里（改名、删了、挪进不扫的目录），同一份登记了两次，或没写放过哪些表 */
export function unknownRegistrations(scanned: readonly string[], exceptions: readonly TestSqlException[] = testSqlExceptions) {
  const files = new Set(scanned);
  return [
    ...exceptions.filter((e) => !files.has(e.file)).map((e) => `${e.file}：登记了但不在扫的测试文件里，删掉或改成新路径`),
    ...exceptions
      .filter((e, i) => exceptions.findIndex((x) => x.file === e.file) !== i)
      .map((e) => `${e.file}：testSqlExceptions 登记了两次`),
    ...exceptions.filter((e) => !e.tables.length || !e.why.trim()).map((e) => `${e.file}：没写放过哪些表或为什么`),
  ];
}

/** 一批最多几份：机器忙时一份要好几毫秒，一批 30 份留足 1 秒的余量 */
const BATCH = 30;

/** 按目录分批（tests/<子目录>、modules/<模块>，大目录再按 BATCH 份切开），每批一条测试，单条不超过 1 秒 */
export function groupByDir(files: readonly string[]): [string, string[]][] {
  const groups = new Map<string, string[]>();
  for (const f of files) {
    const key = f.split('/').slice(0, 2).join('/').replace(/^tests\/[^/]+\.[cm]?[jt]sx?$/, 'tests');
    groups.set(key, [...(groups.get(key) ?? []), f]);
  }
  return [...groups]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([dir, list]) => {
      const parts = Math.ceil(list.length / BATCH);
      return Array.from({ length: parts }, (_, i): [string, string[]] => [
        parts > 1 ? `${dir}（${i + 1}/${parts}）` : dir,
        list.slice(i * BATCH, (i + 1) * BATCH),
      ]);
    });
}
