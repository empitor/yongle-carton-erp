import { isServerPath } from './module-refs.js';
// 读也只由主人（检查名 own-tables）：按终态模块表，服务端每个文件的 SQL 只碰自己模块的表，往下读也不行。
// 用它的：module-own-tables.test.ts（全项目和 module-baseline/own-tables.json 比，只许变小）。
// - 拦什么：SQL 里读、写、建（含建索引、建触发器、建虚表）、删终态主人不是本文件终态模块的表（连读基础的归档标记、审计表、自增序列表也拦）；
//   表名位置是拼出来的读写和建表（含 FROM (${relation})、名字后半截是拼的 cus${x}）；IN、NOT IN 后面直接跟的表名；拼进从别的模块导入的
//   SQL 片段（来源是写出来的含 FROM、JOIN 或裸 IN 表名的文字，经默认导出、转出也算）；交给读写库函数的 SQL 不是本文件写出来的，
//   或整句里拼进了证明不了的值。modules/core/schema/ 和根目录装配也不整类放过（第 9 批建表搬回各模块）。
// - 证明不了就报：只在能确定的时候放过——写出来的 SQL 文字；能追到写出来的字面量的不可变常量（经导入，跨模块的也算；全程只读的
//   对象字面量（含 as const）的属性；两边都是字面常量的 + - * 算式和字符串相接）；本模块的片段函数带着这次的实参；登记过的例外且
//   每一处都对得上；证明得了未篡改的真数组的 map(() => 常量).join(常量)。
//   形参、let、var（含函数内提升的 var）、运行时拼的列表、别的模块的函数和调用结果、被改写或别名化的对象、追不到底的照报
//  （docs/架构/服务端写法.md 认“由常量拼”的写法）。
//   还原得出文字的拼接（module-own-tables-fragments.ts）带着外层那段拼成整句再扫
//  （module-own-tables-statement.ts），按读到的表判，读别人的表照报；还原不出来的，拼在表名位置记“表名拼出来”，交给读写库函数的
//   整句里拼在别处的记“SQL 不是本文件写的”。嵌在已还原进整句的拼接里的模板跟着整句判，不单独判。
//   任何对象的 prepare、exec（含静态可算下标 x['pre' + 'pare']、取出/bind/解构后的别名）以及财务分页入口 pageSql 都算读写库，
//   证明得了是未篡改的正则的 exec 除外（module-sql-calls.ts）。
// - 整句里的表没在 module-map.ts 登记主人就不算（这条检查一直的口径，设计如此）：CTE、子查询别名、临时名都靠这个放过。
// - 已知边界：除已登记的 one/many/count/exists/pageSql 之外的自定义包装函数，调用处只按文字扫读到的表（包装函数自己记“SQL 不是
//   本文件写的”）；没交给读写库函数的片段只在用到它的整句里查；运行时动态算出来的成员名（db[dynName](sql)）认不出；PRAGMA
//   table_info('表') 字符串参数里的表名不按表拆解（基础目录的业务表名字面量另由 core-clean 拦）；全局构造器或原型被篡改
//  （如改写 Array.prototype、Object.prototype、全局 RegExp）、Proxy 拦截等极端运行时篡改不在静态检查范围内。
// - 为什么：重写一个模块只要出口不变，别的模块一个文件都不用动；谁都能直接读表，表结构一改到处跟着改。
// - 被拦了先想什么办法：问表主人模块的出口函数拿数据或改数据；低层要用高层的表，改成调用方传入或高层向低层登记实现；
//   值改成绑定参数 ?，不拼进 SQL。
// - 例外登记在哪：读库包装函数各自原样把自己的 SQL 形参交给自己的连接形参的 prepare，登记在本文件的 foreignSqlExceptions
//   （按形参位置对，过期即失败）；财务表名形参的类型证明见 module-own-tables-finance.ts。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { finalModuleOf, tableOwner } from './module-map.js';
import { isWord, tokenizeSql, type OwnSqlFacts } from './module-own-tables-scan.js';
import { judgeStatement, judgeString, scanString, type Finding, type Site } from './module-own-tables-statement.js';
import { all } from './module-refs.js';
import { makeFileLoader, sqlFacts, type Facts, type FileLoader } from './module-sql.js';
import { functionReturnExpr, spliceImportTarget, traceExportOrigin, unwrapValue } from './module-sql-bindings.js';
import { SQL_ARG, collectSqlCalls, type ForeignDetail, type ImportResolver } from './module-sql-calls.js';
import { buildSqlString, writtenSql } from './module-sql-text.js';

/** SQLite 自带的只读目录表和表值函数：只在读时放过，写或建照拦；sqlite_sequence 归基础，按表主人查 */
const SQLITE_READ_ONLY = new Set([
  'sqlite_master',
  'sqlite_schema',
  'sqlite_temp_master',
  'sqlite_temp_schema',
  'json_each',
  'json_tree',
]);
const isSqliteReadOnly = (table: string) => SQLITE_READ_ONLY.has(table) || table.startsWith('pragma_');

/**
 * 每条只放过一处：登记的顶层函数 fn 原样（形参无默认值、没重新赋值）把自己第 param 个形参（从 0 数）交给自己第 connection 个
 * 形参的 method；param 得是调用处查 SQL 的那个位置（module-sql-calls.ts 的 SQL_ARG）。别的照报，任一项过期即失败。
 */
export type ForeignSqlException = { file: string; fn: string; connection: number; param: number; method: string; why: string };
const sqlFile = 'modules/core/server/storage/sqlite/sql.ts';
export const foreignSqlExceptions: ForeignSqlException[] = [
  { file: sqlFile, fn: 'one', connection: 0, param: 2, method: 'prepare', why: '读单行入口：把自己的 sql 形参转交 db.prepare' },
  { file: sqlFile, fn: 'many', connection: 0, param: 2, method: 'prepare', why: '读多行入口：把自己的 sql 形参转交 db.prepare' },
  { file: sqlFile, fn: 'exists', connection: 0, param: 1, method: 'prepare', why: '查存在入口：把自己的 sql 形参转交 db.prepare' },
  { file: sqlFile, fn: 'count', connection: 0, param: 1, method: 'prepare', why: '计数入口：把自己的 sql 形参转交 db.prepare' },
];

const isRegistered = (e: ForeignSqlException, file: string, { forward }: ForeignDetail) =>
  e.file === file &&
  SQL_ARG[e.fn] === e.param &&
  forward?.fn === e.fn &&
  forward.param === e.param &&
  forward.connection === e.connection &&
  forward.method === e.method;

export type CheckEnv = {
  allowedForeign?: readonly ForeignSqlException[];
  readFile?: (file: string) => string | undefined;
};

/** 写出来的文字里有表源：FROM、JOIN，或 IN、NOT IN 后面直接跟名字（括号里的值列表不算） */
function hasTableClause(facts: Facts, expr: ts.Expression): boolean {
  const returned = ts.isArrowFunction(expr) || ts.isFunctionExpression(expr) ? functionReturnExpr(expr) : expr;
  const body = returned && unwrapValue(returned);
  if (!body || !writtenSql(body)) return false;
  const built = buildSqlString(facts.source, body);
  const tokens = tokenizeSql(built.text, built.splices);
  const named = new Set(['word', 'id', 'splice']);
  return tokens.some((t, i) => isWord(t, 'from', 'join') || (isWord(t, 'in') && named.has(tokens[i + 1]?.kind ?? '')));
}

const OUTER_SQL_HINT = /\b(?:select|from|join|where|into|update|delete|with|having|exists|union)\b/i;

function importedFragmentViolations(file: string, mod: string, facts: Facts, loader: FileLoader): Violation[] {
  const out: Violation[] = [];
  for (const s of facts.strings) {
    if (!OUTER_SQL_HINT.test(s.text)) continue;
    for (const node of s.spliceNodes) {
      const imp = spliceImportTarget(facts.source, node);
      const targetFile = imp ? loader.resolveImport(file, imp.spec) : null;
      const origin = imp && targetFile ? traceExportOrigin(targetFile, imp.exported, loader) : undefined;
      if (!imp || !origin || finalModuleOf(origin.file)?.name === mod) continue;
      if (hasTableClause(origin.facts, origin.expr)) {
        const line = facts.source.getLineAndCharacterOfPosition(node.getStart(facts.source)).line + 1;
        out.push({ module: mod, file, line, what: `拼进别的模块写的 SQL 片段（${imp.label}，${origin.file}）` });
      }
    }
  }
  return out;
}

// ---- 汇总入口 ----

const finalOwnerOfFile = (file: string): string => {
  const mod = finalModuleOf(file);
  if (!mod) throw new Error(file + ' 没有登记进 tests/checks/module-map.ts 的 finalModules');
  return mod.name;
};

const compactSql = (sql: string) => sql.replace(/\s+/g, ' ').trim();

type Report = (line: number, what: string) => void;
type ReadCheck = (tables: readonly string[], line: number) => void;

/** 交给读写库函数、又不是本文件写出来的 SQL：登记的转发各放一处，导入的整句按文字判 */
function checkForeign(site: Site, allowed: readonly ForeignSqlException[], checkFragment: ReadCheck, report: Report) {
  const unused = new Set(allowed);
  for (const f of site.facts.foreignDetails) {
    const entry = [...unused].find((e) => isRegistered(e, site.file, f));
    if (entry) {
      unused.delete(entry);
      continue;
    }
    const verdict = f.reader ? judgeStatement(site, f.expr) : undefined;
    if (Array.isArray(verdict)) checkFragment(verdict, f.line);
    else if (verdict === 'glued') report(f.line, `表名拼出来（拼进来的是 ${compactSql(f.sql)}）`);
    else report(f.line, `SQL 不是本文件写的（${compactSql(f.sql)}）`);
  }
}

type Scanned = { direct: OwnSqlFacts[]; mutations: OwnSqlFacts['dynamicMutations']; findings: Finding[] };

/** 每段 SQL 文字：直接扫出来的，和带着整句判出来的；嵌在已还原进整句的拼接里的模板不单独判（covered），写、建的表名拼出来照记 */
function scanStrings(site: Site): Scanned {
  const { facts } = site;
  const statementCounts = new Map<ts.Node, number>();
  for (const s of facts.statements) statementCounts.set(s, (statementCounts.get(s) ?? 0) + 1);
  const missing = facts.statements.find((s) => !facts.strings.some((str) => str.node === s));
  if (missing) throw new Error(`${site.file} 交给读写库函数的整句没对上合成的 SQL 文字：${missing.getText(facts.source)}`);
  const covered: ts.Node[] = [];
  const out: Scanned = { direct: [], mutations: [], findings: [] };
  for (const str of facts.strings) {
    const found = scanString(site, str);
    const callCount = statementCounts.get(str.node) ?? 0;
    const mutTimes = Math.max(1, callCount);
    for (let i = 0; i < mutTimes; i++) out.mutations.push(...found.dynamicMutations);
    if (covered.some((c) => c.pos <= str.node.pos && str.node.end <= c.end)) continue;
    out.direct.push(found);
    const judged = judgeString(site, str, found, callCount > 0);
    covered.push(...judged.covered);
    for (const f of judged.findings) {
      const times = (f.kind === 'foreign' || f.kind === 'spliced') && callCount > 1 ? callCount : 1;
      for (let i = 0; i < times; i++) out.findings.push(f);
    }
  }
  return out;
}

function factsWithResolver(facts: Facts, resolveImport: ImportResolver): Facts {
  const calls = collectSqlCalls(facts.source, resolveImport);
  return {
    writes: facts.writes,
    triggerTargets: facts.triggerTargets,
    dynamicWrites: facts.dynamicWrites,
    reads: facts.reads,
    dynamicReads: facts.dynamicReads,
    foreignSql: facts.foreignSql,
    creates: facts.creates,
    strings: facts.strings,
    source: facts.source,
    foreignDetails: calls.details,
    statements: calls.statements,
  };
}

/** 单个服务端文件违反“读也只由主人”的条目（纯函数：测试直接喂虚构文件名和 sqlFacts 结果） */
export function ownTableViolations(file: string, facts: Facts = sqlFacts(file), env: CheckEnv = {}): Violation[] {
  const mod = finalOwnerOfFile(file);
  const loader = makeFileLoader(env.readFile);
  const site: Site = { file, facts: env.readFile ? factsWithResolver(facts, loader.resolveImport) : facts, loader };
  const scanned = scanStrings(site);
  const out: Violation[] = [];
  const report: Report = (line, what) => out.push({ module: mod, file, line, what });
  const checkRead = (table: string, line: number) => {
    if (isSqliteReadOnly(table)) return;
    const owner = tableOwner(table, 'final');
    if (owner && owner !== mod) report(line, `读 ${table}（${owner}）`);
  };
  const checkMutation = (verb: '写' | '建', table: string, line: number) => {
    if (isSqliteReadOnly(table)) return report(line, `${verb} ${table}（SQLite）`);
    const owner = tableOwner(table, 'final');
    if (owner && owner !== mod) report(line, `${verb} ${table}（${owner}）`);
  };
  for (const r of scanned.direct.flatMap((s) => s.reads)) checkRead(r.table, r.line);
  for (const w of scanned.direct.flatMap((s) => s.writes)) checkMutation('写', w.table, w.line);
  for (const c of scanned.direct.flatMap((s) => s.creates)) checkMutation('建', c.table, c.line);
  for (const f of scanned.findings) {
    if (f.kind === 'spliced') report(f.line, `表名拼出来（拼进来的是 ${f.splice}）`);
    else if (f.kind === 'foreign') report(f.line, `SQL 不是本文件写的（${compactSql(f.sql)}）`);
    else if (f.kind === 'read') checkRead(f.table, f.line);
    else checkMutation(f.kind === 'write' ? '写' : '建', f.table, f.line);
  }
  for (const d of scanned.mutations) report(d.line, `表名拼出来（拼进来的是 ${d.splice}）`);
  out.push(...importedFragmentViolations(file, mod, facts, site.loader));
  // 按文字判的整句：保留各变体内合并后的读表次数
  const checkFragment: ReadCheck = (tables, line) => {
    for (const table of tables) checkRead(table, line);
  };
  checkForeign(site, env.allowedForeign ?? foreignSqlExceptions, checkFragment, report);
  return out;
}

const serverFiles = () => all.filter((f) => isServerPath(f));

/** 登记了 foreignSqlExceptions 却文件不在、函数不在、不再原样把那个形参交给那个连接形参，或 param 不是调用处查 SQL 的位置的过期项 */
export const staleForeignSqlExceptions = (
  entries: readonly ForeignSqlException[] = foreignSqlExceptions,
  files: readonly string[] = serverFiles(),
  factsOf: (file: string) => Facts = sqlFacts,
): string[] =>
  entries
    .filter((e) => !files.includes(e.file) || !factsOf(e.file).foreignDetails.some((d) => isRegistered(e, e.file, d)))
    .map(
      (e) =>
        `${e.file} 的 ${e.fn}：已经不在，或不再原样把第 ${e.param + 1} 个形参交给第 ${e.connection + 1} 个形参的 ${e.method}` +
        `（调用处查的是第 ${(SQL_ARG[e.fn] ?? -1) + 1} 个），从 foreignSqlExceptions 删掉`,
    );

/** 服务端全部源码文件的违规条目 */
export const projectOwnTableViolations = (): Violation[] => serverFiles().flatMap((f) => ownTableViolations(f));
