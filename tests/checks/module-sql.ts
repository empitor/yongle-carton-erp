// 服务端代码里的 SQL 解析：取出每个文件读、写、建的表名，拼出来的表名位置，以及不是本文件写出来的 SQL。
// module-table-owners.test.ts（按现状查写权限和逆向读）与 module-own-tables.ts（按终态查“读也只由主人”）共用这一份。
// 按 TypeScript 的 UTF-16 偏移把匹配位置算到源码真实行号；触发器头的作用表单独取，体内读写照常查。
// strings、foreignDetails、statements、source 供检查①做词法与符号证明。
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import ts from 'typescript';
import { resolve, scriptKind } from './module-refs.js';
import { collectOldForeignSql, collectSqlCalls, type ForeignDetail, type ImportResolver, type SqlCalls } from './module-sql-calls.js';
import { collectStrings, spliceAt, type SqlString } from './module-sql-text.js';
import { triggerHeads } from './module-own-tables-scan.js';

/**
 * 财务里 FROM、JOIN 后表名位置是拼进来的，但拼的是财务自己的 SQL 片段（片段的文字也在财务文件里，同样受查）
 * 或类型只收 fin_ 表的表名：按“哪个文件拼的什么”登记在这里，module-table-owners 用（module-own-tables 不靠登记，
 * 还原得出文字的按读到的表判）。
 */
export const financeDynamicReads: { file: string; splice: string; why: string }[] = [
  { file: 'modules/finance/server/base/query.ts', splice: 'table', why: 'row() 按编号取财务表的一行：表名参数的类型 FinanceIdTable 只收 fin_ 开头、有 id 列的表，业务表编译不过' },
  { file: 'modules/finance/server/parties/deposits-interest.ts', splice: 'effectiveInterest', why: '本文件的 SQL 片段：有效的压款利息（fin_ 表）' },
  { file: 'modules/finance/server/parties/obligation-sql.ts', splice: 'allocations', why: '本文件的 SQL 片段：往来的核销（fin_ 表）' },
  { file: 'modules/finance/server/cash/invoice-matching.ts', splice: 'snapshotLines', why: 'events/source-snapshot.ts 的片段：事件快照明细的 json_each' },
  { file: 'modules/finance/server/reports/overview.ts', splice: 'snapshotLines', why: 'events/source-snapshot.ts 的片段：事件快照明细的 json_each' },
];

export type Facts = {
  writes: { table: string; line: number }[];
  triggerTargets: { table: string; line: number }[];
  dynamicWrites: number[];
  reads: { table: string; line: number }[];
  dynamicReads: { splice: string; line: number }[];
  foreignSql: { sql: string; line: number }[];
  creates: string[];
  foreignDetails: ForeignDetail[];
  /** 交给读写库函数的写出来的整句（见 module-sql-calls.ts） */
  statements: ts.Expression[];
  strings: SqlString[];
  source: ts.SourceFile;
};

/** FROM 后的表清单到这里结束：括号外遇到这些词 */
const fromListEnd = /\s+(?:where|join|inner|left|right|cross|full|natural|outer|group|order|limit|having|union|except|intersect|window|on|using|returning|select)\b/iy;
/** 看一项开头的多少个字就够认出表名（空白、库名、引号、表名） */
const ITEM_HEAD = 200;
/** 一项开头的表名，带库名（main.t、"main"."t"）的取点后面的 */
const qualifiedTable = /^(?:["`[]?[a-z_][a-z0-9_]*["`\]]?\s*\.\s*)?["`[]?([a-z_][a-z0-9_]*)/i;

/** FROM 后面那段表清单（从 from 起，到括号外的右括号、分号、WHERE、JOIN 这类词为止），按括号外的逗号切开，给每一项的起点 */
export function fromList(sql: string, from: number): number[] {
  const starts = [from];
  let depth = 0;
  for (let i = from; i < sql.length; i++) {
    const c = sql[i];
    if (depth === 0 && (c === ')' || c === ';')) break;
    if (depth === 0 && /\s/.test(c)) {
      fromListEnd.lastIndex = i;
      if (fromListEnd.test(sql)) break;
    }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth === 0) starts.push(i + 1);
  }
  return starts;
}

/**
 * 一段 SQL 读的表：JOIN 后的那一项、FROM 后逗号分开的每一项（FROM a x, b y），带库名的取表名（main.t）；
 * 括号开头的子查询由它里面的 FROM 自己取。表名位置是拼进来的（\u0001），记下拼进来的是什么（splices 里同位置的名字）。
 * 每个表名带它在 SQL 里的位置（at），好算回源码的行号。
 */
function sqlReads(sql: string, splices: readonly string[]) {
  const tables: { table: string; at: number }[] = [];
  const dynamic: { splice: string; at: number }[] = [];
  const item = (at: number) => {
    const slice = sql.slice(at, at + ITEM_HEAD);
    const p = slice.trimStart();
    const start = at + slice.length - p.length;
    if (/^["`[]?\u0001/.test(p)) {
      const pos = sql.indexOf('\u0001', start);
      dynamic.push({ splice: spliceAt(sql, pos, splices), at: pos });
    }
    const m = qualifiedTable.exec(p);
    if (m) tables.push({ table: m[1].toLowerCase(), at: start + m[0].length - m[1].length });
  };
  for (const m of sql.matchAll(/\bjoin\s+/gi)) item(m.index + m[0].length);
  for (const m of sql.matchAll(/\bfrom\s+/gi)) fromList(sql, m.index + m[0].length).forEach(item);
  return { tables, dynamic };
}

function virtualCandidates(raw: string, isDirSpec: boolean): string[] {
  if (isDirSpec) return [raw + '/index.ts', raw + '/index.tsx', raw + '/index.js', raw + '/index.mjs', raw + '/index.cjs'];
  if (raw.endsWith('.js')) return [raw, raw.slice(0, -3) + '.ts'];
  if (raw.endsWith('.mjs')) return [raw, raw.slice(0, -4) + '.mts'];
  if (raw.endsWith('.cjs')) return [raw, raw.slice(0, -4) + '.cts'];
  if (raw.endsWith('.jsx')) return [raw, raw.slice(0, -4) + '.tsx'];
  return [raw, raw + '.ts', raw + '.tsx', raw + '/index.ts', raw + '/index.js'];
}

export function makeFileLoader(readFile?: (file: string) => string | undefined) {
  const virtualFacts = new Map<string, Facts>();
  const resolveImport: ImportResolver = (from, spec) => {
    if (!spec.startsWith('.')) return null;
    const clean = spec.replace(/\?.*$/, '');
    const isDirSpec = /(?:^|\/)\.{0,2}$/.test(clean);
    const raw = posix.normalize(posix.join(posix.dirname(from), clean)).replace(/\/$/, '');
    if (readFile) {
      for (const c of virtualCandidates(raw, isDirSpec)) if (readFile(c) !== undefined) return c;
    }
    if (isDirSpec) {
      for (const c of virtualCandidates(raw, true)) if (existsSync(c)) return c;
      return null;
    }
    return resolve(from, spec);
  };
  const getFacts = (f: string): Facts | undefined => {
    if (readFile) {
      const text = readFile(f);
      if (text === undefined) return existsSync(f) ? sqlFacts(f) : undefined;
      let hit = virtualFacts.get(f);
      if (!hit) virtualFacts.set(f, (hit = sqlFacts(f, text, resolveImport)));
      return hit;
    }
    return existsSync(f) ? sqlFacts(f) : undefined;
  };
  return { getFacts, resolveImport };
}

export type FileLoader = ReturnType<typeof makeFileLoader>;

// ON UPDATE CASCADE、DO UPDATE SET 这类不是写表
const NOT_TABLE = new Set(['set', 'cascade', 'restrict', 'no']);
const OLD_NAME = '["`\\[]?([a-z_][a-z0-9_]*)';
const OLD_WRITE_RE = new RegExp(
  '\\b(?:into|update(?:\\s+or\\s+\\w+)?|delete\\s+from|drop\\s+(?:table|view)(?:\\s+if\\s+exists)?|alter\\s+table)\\s+' +
    OLD_NAME,
  'gi',
);
const OLD_DYN_WRITE_RE = /\b(?:into|update|delete\s+from|drop\s+table(?:\s+if\s+exists)?|alter\s+table)\s*["`[]?\u0001/i;
const OLD_CREATE_RE = new RegExp(
  '\\bcreate\\s+(?:temp(?:orary)?\\s+)?(?:table|view)\\s+(?:if\\s+not\\s+exists\\s+)?' + OLD_NAME,
  'gi',
);
const factsCache = new Map<string, Facts>();

function collectWrites(facts: Facts, s: SqlString, lineAt: (at: number) => number) {
  const triggers = triggerHeads(s);
  for (const { target } of triggers) {
    if (target.kind === 'dynamic') facts.dynamicWrites.push(lineAt(target.at));
    else facts.triggerTargets.push({ table: target.table, line: lineAt(target.at) });
  }
  for (const m of s.text.matchAll(OLD_WRITE_RE)) {
    const name = m[1].toLowerCase();
    if (NOT_TABLE.has(name) || triggers.some(({ eventAt, target }) => m.index >= eventAt && m.index < target.at)) continue;
    facts.writes.push({ table: name, line: lineAt(m.index + m[0].length - m[1].length) });
  }
  const dynWrite = OLD_DYN_WRITE_RE.exec(s.text);
  if (dynWrite) facts.dynamicWrites.push(lineAt(s.text.indexOf('\u0001', dynWrite.index)));
}

export function sqlFacts(f: string, text?: string, resolveImport?: ImportResolver): Facts {
  const useCache = text === undefined && !resolveImport;
  const cached = useCache ? factsCache.get(f) : undefined;
  if (cached) return cached;
  const source = ts.createSourceFile(f, text ?? readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, scriptKind(f));
  const strings = collectStrings(source);
  let detailed: SqlCalls | undefined;
  const loadDetailed = () => (detailed ??= collectSqlCalls(source, resolveImport));
  const facts: Facts = {
    writes: [],
    triggerTargets: [],
    dynamicWrites: [],
    reads: [],
    dynamicReads: [],
    foreignSql: collectOldForeignSql(source),
    creates: [],
    get foreignDetails() {
      return loadDetailed().details;
    },
    get statements() {
      return loadDetailed().statements;
    },
    strings,
    source,
  };
  for (const s of strings) {
    const lineAt = (at: number) => s.lines[at] ?? s.line;
    collectWrites(facts, s, lineAt);
    const read = sqlReads(s.text, s.splices);
    for (const r of read.tables) facts.reads.push({ table: r.table, line: lineAt(r.at) });
    for (const d of read.dynamic) facts.dynamicReads.push({ splice: d.splice, line: lineAt(d.at) });
    for (const m of s.text.matchAll(OLD_CREATE_RE)) facts.creates.push(m[1].toLowerCase());
  }
  if (useCache) factsCache.set(f, facts);
  return facts;
}
