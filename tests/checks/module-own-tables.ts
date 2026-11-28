// 读也只由主人（检查名 own-tables）：按终态模块表，服务端每个文件的 SQL 只碰自己模块的表，往下读也不行。
// 用它的：module-own-tables.test.ts（全项目和 module-baseline/own-tables.json 比，只许变小）。
// - 拦什么：SQL 里读、写、建（含建索引、建触发器）、删终态主人不是本文件终态模块的表（连读基础的归档标记、审计表、自增序列表也拦）；
//   表名位置是拼出来的读写和建表（含 FROM (${relation})）；拼进从别的模块导入的 SQL 片段（来源是写出来的含 FROM/JOIN 的文字）；
//   交给读写库函数的 SQL 不是本文件写出来的（foreignSql）。server/core/schema/ 和根目录装配也不整类放过（第 9 批建表搬回各模块）。
// - 已知边界：非表名位置拼进同文件的片段、算不出来源的参数或动态表达式、来源不是含 FROM/JOIN 的静态 SQL 文字的不在这里报；
//   PRAGMA table_info('表') 字符串参数里的表名不按表拆解（基础目录的业务表名字面量另由 core-clean 拦）。
// - 为什么：重写一个模块只要出口不变，别的模块一个文件都不用动；谁都能直接读表，表结构一改到处跟着改。
// - 被拦了先想什么办法：问表主人模块的出口函数拿数据或改数据；低层要用高层的表，改成调用方传入或高层向低层登记实现。
// - 例外登记在哪：财务里受 FinanceIdTable 约束或只含 fin_ 表和 json_each 的只读拼接登记在 module-sql.ts 的 financeDynamicReads
//   （逐处做类型或片段内容证明）；读库包装函数各自转发的 SQL 参数登记在本文件的 foreignSqlExceptions（过期即失败）。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { finalModuleOf, tableOwner } from './module-map.js';
import { all } from './module-refs.js';
import {
  buildSqlString,
  financeDynamicReads,
  functionReturnExpr,
  isFinanceIdTableParam,
  makeFileLoader,
  resolveIdentifierBinding,
  spliceAt,
  spliceImportTarget,
  spliceIndex,
  sqlFacts,
  traceExportOrigin,
  unwrapCallableBody,
  unwrapParens,
  writtenSql,
  type Facts,
  type FileLoader,
  type SqlString,
} from './module-sql.js';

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

/** 只放过登记的顶层转发函数各自接收的那个 SQL 形参；同文件其他函数或非该形参照报，任一项过期即失败 */
export type ForeignSqlException = { file: string; fn: string; param: string; why: string };
export const foreignSqlExceptions: ForeignSqlException[] = [
  { file: 'server/core/storage/sqlite/sql.ts', fn: 'one', param: 'sql', why: '读单行入口：把自己的 sql 形参转交 db.prepare' },
  { file: 'server/core/storage/sqlite/sql.ts', fn: 'many', param: 'sql', why: '读多行入口：把自己的 sql 形参转交 db.prepare' },
  { file: 'server/core/storage/sqlite/sql.ts', fn: 'exists', param: 'sql', why: '查存在入口：把自己的 sql 形参转交 db.prepare' },
  { file: 'server/core/storage/sqlite/sql.ts', fn: 'count', param: 'sql', why: '计数入口：把自己的 sql 形参转交 db.prepare' },
];

// ---- SQL 词法切分与语句/括号作用域解析（只给本检查用） ----

type Token =
  | { kind: 'word'; value: string; at: number }
  | { kind: 'id'; value: string; at: number }
  | { kind: 'splice'; value: string; index: number; at: number }
  | { kind: 'punct'; value: string; at: number }
  | { kind: 'other'; at: number };

type DynamicHit = { splice: string; expr?: ts.Expression; line: number };
type OwnSqlFacts = {
  reads: { table: string; line: number }[];
  writes: { table: string; line: number }[];
  creates: { table: string; line: number }[];
  dynamicReads: DynamicHit[];
  dynamicMutations: DynamicHit[];
};

function readSingleQuotedToken(sql: string, open: number, splices: readonly string[]): { token: Token; next: number } {
  let i = open + 1;
  while (i < sql.length) {
    if (sql[i] === "'" && sql[i + 1] === "'") i += 2;
    else if (sql[i] === "'") {
      const inner = sql.slice(open + 1, i).replaceAll("''", "'");
      if (inner.includes('\u0001') && /^[a-z0-9_\u0001]+$/i.test(inner)) {
        const pos = sql.indexOf('\u0001', open + 1);
        return { token: { kind: 'splice', value: spliceAt(sql, pos, splices), index: spliceIndex(sql, pos), at: pos }, next: i + 1 };
      }
      const token: Token = /^[a-z_][a-z0-9_]*$/i.test(inner)
        ? { kind: 'id', value: inner.toLowerCase(), at: open + 1 }
        : { kind: 'other', at: open };
      return { token, next: i + 1 };
    } else i++;
  }
  return { token: { kind: 'other', at: open }, next: sql.length };
}

function readQuotedIdent(sql: string, open: number, splices: readonly string[]): { token: Token; next: number } {
  const closeChar = sql[open] === '[' ? ']' : sql[open];
  let i = open + 1;
  while (i < sql.length) {
    if (closeChar !== ']' && sql[i] === closeChar && sql[i + 1] === closeChar) i += 2;
    else if (sql[i] === closeChar) {
      const inner = sql.slice(open + 1, i);
      if (inner.includes('\u0001')) {
        const pos = sql.indexOf('\u0001', open + 1);
        return { token: { kind: 'splice', value: spliceAt(sql, pos, splices), index: spliceIndex(sql, pos), at: pos }, next: i + 1 };
      }
      const token: Token = /^[a-z_][a-z0-9_]*$/i.test(inner)
        ? { kind: 'id', value: inner.toLowerCase(), at: open + 1 }
        : { kind: 'other', at: open };
      return { token, next: i + 1 };
    } else i++;
  }
  return { token: { kind: 'other', at: open }, next: open + 1 };
}

function readWordOrSplice(sql: string, start: number, splices: readonly string[]): { token: Token; next: number } {
  if (sql[start] === '\u0001') {
    let i = start + 1;
    while (i < sql.length && (/[a-z0-9_]/i.test(sql[i]) || sql[i] === '\u0001')) i++;
    return { token: { kind: 'splice', value: spliceAt(sql, start, splices), index: spliceIndex(sql, start), at: start }, next: i };
  }
  let i = start;
  while (i < sql.length && /[a-z0-9_]/i.test(sql[i])) i++;
  return { token: { kind: 'word', value: sql.slice(start, i).toLowerCase(), at: start }, next: i };
}

function tokenizeSql(sql: string, splices: readonly string[]): Token[] {
  const out: Token[] = [];
  for (let i = 0; i < sql.length; ) {
    const c = sql[i];
    if (/\s/.test(c)) i++;
    else if (c === '-' && sql[i + 1] === '-') {
      const nl = sql.indexOf('\n', i + 2);
      i = nl < 0 ? sql.length : nl + 1;
    } else if (c === '/' && sql[i + 1] === '*' && sql.includes('*/', i + 2)) {
      i = sql.indexOf('*/', i + 2) + 2;
    } else if (c === "'") {
      const r = readSingleQuotedToken(sql, i, splices);
      out.push(r.token);
      i = r.next;
    } else if (c === '"' || c === '`' || c === '[') {
      const r = readQuotedIdent(sql, i, splices);
      out.push(r.token);
      i = r.next;
    } else if (c === '\u0001' || /[a-z_]/i.test(c)) {
      const r = readWordOrSplice(sql, i, splices);
      out.push(r.token);
      i = r.next;
    } else if ('(),;.'.includes(c)) {
      out.push({ kind: 'punct', value: c, at: i++ });
    } else {
      if (out.at(-1)?.kind !== 'other') out.push({ kind: 'other', at: i });
      i++;
    }
  }
  return out;
}

const NOT_TABLE = new Set(['set', 'cascade', 'restrict', 'no']);
const FROM_STOP = new Set([
  'where', 'join', 'inner', 'left', 'right', 'cross', 'full', 'natural', 'outer',
  'group', 'order', 'limit', 'having', 'union', 'except', 'intersect', 'window',
  'on', 'using', 'returning', 'select', 'values', 'set', 'into', 'from',
]);

const isWord = (t: Token | undefined, ...words: string[]) => t?.kind === 'word' && words.includes(t.value);
const isPunct = (t: Token | undefined, p: string) => t?.kind === 'punct' && t.value === p;
const isIdent = (t: Token | undefined): t is Extract<Token, { kind: 'word' | 'id' }> =>
  t?.kind === 'word' || t?.kind === 'id';

function matchParen(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (isPunct(tokens[i], '(')) depth++;
    else if (isPunct(tokens[i], ')') && --depth === 0) return i;
  }
  return tokens.length;
}

type TableTarget =
  | { kind: 'table'; schema?: string; table: string; at: number; next: number }
  | { kind: 'dynamic'; splice: string; index: number; at: number; next: number };

function readTableTarget(tokens: readonly Token[], i: number): TableTarget | undefined {
  const first = tokens[i];
  if (isIdent(first) && isPunct(tokens[i + 1], '.')) {
    const third = tokens[i + 2];
    if (third?.kind === 'splice') return { kind: 'dynamic', splice: third.value, index: third.index, at: third.at, next: i + 3 };
    if (isIdent(third)) return { kind: 'table', schema: first.value, table: third.value, at: third.at, next: i + 3 };
    return undefined;
  }
  if (first?.kind === 'splice') return { kind: 'dynamic', splice: first.value, index: first.index, at: first.at, next: i + 1 };
  if (first?.kind === 'id') return { kind: 'table', table: first.value, at: first.at, next: i + 1 };
  if (first?.kind === 'word' && !FROM_STOP.has(first.value) && !NOT_TABLE.has(first.value))
    return { kind: 'table', table: first.value, at: first.at, next: i + 1 };
  return undefined;
}

function skipIfNotExists(tokens: readonly Token[], q: number): number {
  return isWord(tokens[q], 'if') && isWord(tokens[q + 1], 'not') && isWord(tokens[q + 2], 'exists') ? q + 3 : q;
}

function createTargetAt(tokens: readonly Token[], i: number): number | undefined {
  let q = i + 1;
  if (isWord(tokens[q], 'temp', 'temporary')) q++;
  if (isWord(tokens[q], 'table', 'view')) return skipIfNotExists(tokens, q + 1);
  if (isWord(tokens[q], 'trigger')) {
    q = skipIfNotExists(tokens, q + 1);
    const trg = readTableTarget(tokens, q);
    if (trg) q = trg.next;
    while (q < tokens.length && !isWord(tokens[q], 'begin') && !isPunct(tokens[q], ';')) {
      if (isWord(tokens[q], 'on')) return q + 1;
      q++;
    }
    return undefined;
  }
  if (isWord(tokens[q], 'unique')) q++;
  if (!isWord(tokens[q], 'index')) return undefined;
  q = skipIfNotExists(tokens, q + 1);
  const idx = readTableTarget(tokens, q);
  if (idx) q = idx.next;
  return isWord(tokens[q], 'on') ? q + 1 : undefined;
}

function writeTargetAt(tokens: readonly Token[], i: number): number | undefined {
  if (isWord(tokens[i], 'into') && !isWord(tokens[i - 1], 'vacuum')) return i + 1;
  if (isWord(tokens[i], 'update') && !isWord(tokens[i - 1], 'on', 'do'))
    return isWord(tokens[i + 1], 'or') && tokens[i + 2]?.kind === 'word' ? i + 3 : i + 1;
  if (isWord(tokens[i], 'delete') && isWord(tokens[i + 1], 'from')) return i + 2;
  if (isWord(tokens[i], 'alter') && isWord(tokens[i + 1], 'table')) return i + 2;
  if (isWord(tokens[i], 'drop') && isWord(tokens[i + 1], 'table', 'view'))
    return isWord(tokens[i + 2], 'if') && isWord(tokens[i + 3], 'exists') ? i + 4 : i + 2;
  return undefined;
}

type ScanCtx = { tokens: readonly Token[]; str: SqlString; out: OwnSqlFacts };
const lineOfAt = (ctx: ScanCtx, at: number) => ctx.str.lines[at] ?? ctx.str.line;

function recordWriteOrCreate(ctx: ScanCtx, kind: 'writes' | 'creates', target: TableTarget | undefined) {
  if (!target) return;
  if (target.kind === 'dynamic')
    ctx.out.dynamicMutations.push({ splice: target.splice, expr: ctx.str.spliceNodes[target.index], line: lineOfAt(ctx, target.at) });
  else ctx.out[kind].push({ table: target.table, line: lineOfAt(ctx, target.at) });
}

function readFromItem(ctx: ScanCtx, at: number, ctes: ReadonlySet<string>): void {
  const { tokens } = ctx;
  if (isPunct(tokens[at], '(')) {
    const close = matchParen(tokens, at);
    if (!isWord(tokens[at + 1], 'select', 'with', 'values')) readFromClause(ctx, at + 1, close, ctes);
    return;
  }
  const target = readTableTarget(tokens, at);
  if (!target) return;
  if (target.kind === 'dynamic')
    ctx.out.dynamicReads.push({ splice: target.splice, expr: ctx.str.spliceNodes[target.index], line: lineOfAt(ctx, target.at) });
  else if (target.schema || !ctes.has(target.table)) ctx.out.reads.push({ table: target.table, line: lineOfAt(ctx, target.at) });
}

function readFromClause(ctx: ScanCtx, start: number, limit: number, ctes: ReadonlySet<string>): void {
  readFromItem(ctx, start, ctes);
  let depth = 0;
  for (let i = start; i < limit; i++) {
    const t = ctx.tokens[i];
    if (depth === 0 && (isPunct(t, ')') || isPunct(t, ';') || (t.kind === 'word' && FROM_STOP.has(t.value)))) break;
    if (isPunct(t, '(')) depth++;
    else if (isPunct(t, ')')) depth--;
    else if (depth === 0 && isPunct(t, ',')) readFromItem(ctx, i + 1, ctes);
  }
}

/** 同一个 WITH 子句先收齐全部 CTE 名字加入当前作用域，再依次扫描各定义体 */
function consumeWithClause(ctx: ScanCtx, at: number, ctes: Set<string>): number {
  const { tokens } = ctx;
  let p = isWord(tokens[at + 1], 'recursive') ? at + 2 : at + 1;
  const bodies: [number, number][] = [];
  while (p < tokens.length) {
    if (tokens[p]?.kind === 'splice') {
      p++;
      if (!isPunct(tokens[p], ',')) break;
      p++;
      continue;
    }
    const id = tokens[p];
    if (!isIdent(id)) break;
    let q = isPunct(tokens[p + 1], '(') ? matchParen(tokens, p + 1) + 1 : p + 1;
    if (!isWord(tokens[q], 'as')) break;
    q++;
    if (isWord(tokens[q], 'not')) q++;
    if (isWord(tokens[q], 'materialized')) q++;
    if (!isPunct(tokens[q], '(')) break;
    const close = matchParen(tokens, q);
    ctes.add(id.value);
    bodies.push([q + 1, close]);
    p = close + 1;
    if (!isPunct(tokens[p], ',')) break;
    p++;
  }
  for (const [bStart, bClose] of bodies) scanTokenRange(ctx, bStart, bClose, ctes);
  return p;
}

function scanTokenRange(ctx: ScanCtx, start: number, end: number, outerCtes: ReadonlySet<string>): void {
  const { tokens } = ctx;
  let ctes = new Set(outerCtes);
  for (let i = start; i < end; ) {
    if (isPunct(tokens[i], ';')) {
      ctes = new Set(outerCtes);
      i++;
    } else if (isPunct(tokens[i], '(')) {
      const close = matchParen(tokens, i);
      scanTokenRange(ctx, i + 1, close, ctes);
      i = close + 1;
    } else if (isWord(tokens[i], 'with')) {
      const next = consumeWithClause(ctx, i, ctes);
      i = next > i ? next : i + 1;
    } else {
      if (isWord(tokens[i], 'join')) readFromItem(ctx, i + 1, ctes);
      else if (isWord(tokens[i], 'from') && !isWord(tokens[i - 1], 'delete')) readFromClause(ctx, i + 1, end, ctes);
      else if (isWord(tokens[i], 'create')) recordWriteOrCreate(ctx, 'creates', readTableTarget(tokens, createTargetAt(tokens, i) ?? -1));
      else recordWriteOrCreate(ctx, 'writes', readTableTarget(tokens, writeTargetAt(tokens, i) ?? -1));
      i++;
    }
  }
}

function ownSqlFacts(strings: readonly SqlString[]): OwnSqlFacts {
  const out: OwnSqlFacts = { reads: [], writes: [], creates: [], dynamicReads: [], dynamicMutations: [] };
  for (const str of strings) {
    const ctx: ScanCtx = { tokens: tokenizeSql(str.text, str.splices), str, out };
    scanTokenRange(ctx, 0, ctx.tokens.length, new Set());
  }
  return out;
}

// ---- financeDynamicReads 证明与跨模块 SQL 片段检查 ----

export type CheckEnv = {
  allowedForeign?: readonly ForeignSqlException[];
  readFile?: (file: string) => string | undefined;
};

type ProveCtx = { file: string; facts: Facts; loader: FileLoader; seen: Set<string> };

function proveFinanceFragmentExpr(pctx: ProveCtx, expr: ts.Expression, asFromTarget: boolean): boolean {
  if (!writtenSql(expr)) return false;
  const built = buildSqlString(pctx.facts.source, expr);
  const probe: SqlString = asFromTarget
    ? { ...built, text: 'SELECT * FROM ' + built.text, lines: [...Array<number>(14).fill(built.line), ...built.lines] }
    : built;
  const scanned = ownSqlFacts([probe]);
  if (scanned.writes.length || scanned.creates.length || scanned.dynamicReads.length || scanned.dynamicMutations.length) return false;
  if (scanned.reads.some((r) => !r.table.startsWith('fin_') && r.table !== 'json_each')) return false;
  for (const sub of built.spliceNodes) if (!proveNestedSplice(pctx, unwrapParens(sub))) return false;
  return !asFromTarget || scanned.reads.length > 0;
}

function proveNestedSplice(pctx: ProveCtx, sub: ts.Expression): boolean {
  if (ts.isStringLiteralLike(sub)) return true;
  if (ts.isConditionalExpression(sub)) return proveNestedSplice(pctx, sub.whenTrue) && proveNestedSplice(pctx, sub.whenFalse);
  if (ts.isIdentifier(sub)) {
    const b = resolveIdentifierBinding(pctx.facts.source, sub);
    return b?.kind === 'param' || proveFinanceSymbol(pctx, sub, false);
  }
  return ts.isCallExpression(sub) && ts.isIdentifier(sub.expression) && proveFinanceSymbol(pctx, sub.expression, false);
}

function proveImportedFinanceSymbol(pctx: ProveCtx, spec: string, imported: string, asFromTarget: boolean): boolean {
  const targetFile = pctx.loader.resolveImport(pctx.file, spec);
  if (!targetFile || finalModuleOf(targetFile)?.name !== '财务') return false;
  const origin = traceExportOrigin(targetFile, imported, pctx.loader);
  const body = unwrapCallableBody(origin?.expr);
  return !!origin && !!body && proveFinanceFragmentExpr({ ...pctx, file: origin.file, facts: origin.facts }, body, asFromTarget);
}

function proveFinanceSymbol(pctx: ProveCtx, id: ts.Identifier, asFromTarget: boolean): boolean {
  const key = `${pctx.file}#${id.text}#${asFromTarget ? 1 : 0}`;
  if (pctx.seen.has(key)) return true;
  pctx.seen.add(key);
  const b = resolveIdentifierBinding(pctx.facts.source, id);
  if (b?.kind === 'top-var' && b.isConst) {
    const target = unwrapCallableBody(b.init);
    return !!target && proveFinanceFragmentExpr(pctx, target, asFromTarget);
  }
  if (b?.kind === 'top-fn') {
    const ret = functionReturnExpr(b.fnNode);
    return !!ret && proveFinanceFragmentExpr(pctx, ret, asFromTarget);
  }
  return b?.kind === 'import' ? proveImportedFinanceSymbol(pctx, b.spec, b.imported, asFromTarget) : false;
}

/** 验证 financeDynamicReads 命中的那一处动态读取确实满足 FinanceIdTable 约束或只含 fin_/json_each 的片段 */
function proveFinanceDynamicRead(file: string, facts: Facts, hit: DynamicHit, loader: FileLoader): boolean {
  if (!financeDynamicReads.some((e) => e.file === file && e.splice === hit.splice) || !hit.expr) return false;
  const raw = unwrapParens(hit.expr);
  const pctx: ProveCtx = { file, facts, loader, seen: new Set() };
  if (ts.isIdentifier(raw)) {
    const b = resolveIdentifierBinding(facts.source, raw);
    if (b?.kind === 'param' && isFinanceIdTableParam(facts.source, b.param, b.fnNode)) return true;
    return proveFinanceSymbol(pctx, raw, true);
  }
  return ts.isCallExpression(raw) && ts.isIdentifier(raw.expression) && proveFinanceSymbol(pctx, raw.expression, true);
}

function hasFromOrJoinClause(facts: Facts, expr: ts.Expression): boolean {
  const body = ts.isArrowFunction(expr) || ts.isFunctionExpression(expr) ? functionReturnExpr(expr) : expr;
  if (!body || !writtenSql(body)) return false;
  const built = buildSqlString(facts.source, body);
  return tokenizeSql(built.text, built.splices).some((t) => isWord(t, 'from', 'join'));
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
      if (hasFromOrJoinClause(origin.facts, origin.expr)) {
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

/** 单个服务端文件违反“读也只由主人”的条目（纯函数：测试直接喂虚构文件名和 sqlFacts 结果） */
export function ownTableViolations(file: string, facts: Facts = sqlFacts(file), env: CheckEnv = {}): Violation[] {
  const mod = finalOwnerOfFile(file);
  const allowedForeign = env.allowedForeign ?? foreignSqlExceptions;
  const loader = makeFileLoader(env.readFile);
  const own = ownSqlFacts(facts.strings);
  const out: Violation[] = [];
  for (const r of own.reads) {
    if (isSqliteReadOnly(r.table)) continue;
    const owner = tableOwner(r.table, 'final');
    if (owner && owner !== mod) out.push({ module: mod, file, line: r.line, what: `读 ${r.table}（${owner}）` });
  }
  const checkMutation = (verb: '写' | '建', items: readonly { table: string; line: number }[]) => {
    for (const item of items) {
      if (isSqliteReadOnly(item.table)) {
        out.push({ module: mod, file, line: item.line, what: `${verb} ${item.table}（SQLite）` });
        continue;
      }
      const owner = tableOwner(item.table, 'final');
      if (owner && owner !== mod) out.push({ module: mod, file, line: item.line, what: `${verb} ${item.table}（${owner}）` });
    }
  };
  checkMutation('写', own.writes);
  checkMutation('建', own.creates);
  for (const d of own.dynamicReads) {
    if (proveFinanceDynamicRead(file, facts, d, loader)) continue;
    out.push({ module: mod, file, line: d.line, what: `表名拼出来（拼进来的是 ${d.splice}）` });
  }
  for (const d of own.dynamicMutations)
    out.push({ module: mod, file, line: d.line, what: `表名拼出来（拼进来的是 ${d.splice}）` });
  out.push(...importedFragmentViolations(file, mod, facts, loader));
  for (const f of facts.foreignDetails) {
    if (allowedForeign.some((e) => e.file === file && e.fn === f.topFn && e.param === f.ownParam)) continue;
    out.push({ module: mod, file, line: f.line, what: `SQL 不是本文件写的（${compactSql(f.sql)}）` });
  }
  return out;
}

const serverFiles = () => all.filter((f) => f.startsWith('server/'));

/** 登记了 foreignSqlExceptions 却文件不在、函数不在或不再把该形参转交底层连接的过期项 */
export const staleForeignSqlExceptions = (
  entries: readonly ForeignSqlException[] = foreignSqlExceptions,
  files: readonly string[] = serverFiles(),
  factsOf: (file: string) => Facts = sqlFacts,
): string[] =>
  entries
    .filter((e) => !files.includes(e.file) || !factsOf(e.file).foreignDetails.some((d) => d.topFn === e.fn && d.ownParam === e.param))
    .map((e) => `${e.file} 的 ${e.fn}(${e.param})：已经不在或不再转发该 SQL 参数，从 foreignSqlExceptions 删掉`);

/** 服务端全部源码文件的违规条目 */
export const projectOwnTableViolations = (): Violation[] => serverFiles().flatMap((f) => ownTableViolations(f));
