// 检查①（module-own-tables.ts）的 SQL 词法切分和语句、括号、WITH 作用域扫描：一段 SQL 读、写、建了哪些表，哪些表名位置是拼进来的。
import ts from 'typescript';
import { spliceAt, spliceIndex, type SqlString } from './module-sql-text.js';

type SpliceRef = { value: string; index: number; at: number };
type Token =
  /** glued：名字后面紧挨着拼进来的那一处（cus${tail}），名字有一截可能是拼出来的 */
  | { kind: 'word'; value: string; at: number; glued?: SpliceRef }
  | { kind: 'id'; value: string; at: number }
  | { kind: 'splice'; value: string; index: number; at: number }
  | { kind: 'punct'; value: string; at: number }
  | { kind: 'other'; at: number };

/** at：拼接处在这段文字里的位置；start：这个名字的开头（名字前半截写死、后面拼的，是写死那截的开头，否则和 at 一样） */
export type DynamicHit = { splice: string; expr?: ts.Expression; line: number; at: number; start: number };
type Named = { table: string; line: number; at: number };
export type OwnSqlFacts = {
  reads: Named[];
  writes: Named[];
  creates: Named[];
  dynamicReads: DynamicHit[];
  dynamicMutations: DynamicHit[];
  /** IN、NOT IN 后面直接拼进来的：可能是表名，和 FROM 后的拼接一样要判 */
  inSplices: DynamicHit[];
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

/** 第 index 处拼接（后面紧跟着 next 这个字）的开头不会接上前面的名字 */
type Apart = (index: number, next: string) => boolean;

/** 接得上名字的字：字母、数字、_、$、点（库名.表名）、非 ASCII，和还原不出来的拼接 */
const NAME_CHAR = /[a-z0-9_$.\u0001]|[^\0-\x7f]/i;

/** 拼进来的每种开头都隔得开：是隔开的字，或是空的而后面写死的那个字隔得开（后面没字了也算） */
const apartFrom = (heads: readonly string[] | undefined, next: string) =>
  !!heads && heads.every((h) => (h ? !NAME_CHAR.test(h) : !NAME_CHAR.test(next)));

function readWordOrSplice(sql: string, start: number, splices: readonly string[], apart?: Apart): { token: Token; next: number } {
  if (sql[start] === '\u0001') {
    let i = start + 1;
    while (i < sql.length && (/[a-z0-9_]/i.test(sql[i]) || sql[i] === '\u0001')) i++;
    return { token: { kind: 'splice', value: spliceAt(sql, start, splices), index: spliceIndex(sql, start), at: start }, next: i };
  }
  let i = start;
  while (i < sql.length && /[a-z0-9_]/i.test(sql[i])) i++;
  const index = sql[i] === '\u0001' ? spliceIndex(sql, i) : -1;
  const glued = index >= 0 && !apart?.(index, sql[i + 1] ?? '') ? { value: spliceAt(sql, i, splices), index, at: i } : undefined;
  return { token: { kind: 'word', value: sql.slice(start, i).toLowerCase(), at: start, glued }, next: i };
}

/** apart：名字后面紧挨着的那处拼接开头隔不隔得开；不给就一律当名字有一截是拼的 */
export function tokenizeSql(sql: string, splices: readonly string[], apart?: Apart): Token[] {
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
      const r = readWordOrSplice(sql, i, splices, apart);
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
/** 同一层的表源清单到这些词才结束：JOIN、ON、USING 还在清单里，后面再用逗号连的表也是表源 */
const SOURCE_LIST_END = new Set([
  'where', 'group', 'order', 'limit', 'having', 'union', 'except', 'intersect', 'window',
  'returning', 'select', 'values', 'set', 'into', 'from',
]);

export const isWord = (t: Token | undefined, ...words: string[]) => t?.kind === 'word' && words.includes(t.value);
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
  | { kind: 'dynamic'; splice: string; index: number; at: number; start: number; next: number };

/** 表名那个词：本身是拼进来的，或后面紧挨着拼接（名字有一截是拼的），算拼出来的表名 */
function nameTarget(token: Token, next: number): TableTarget | undefined {
  if (token.kind === 'splice') return { kind: 'dynamic', splice: token.value, index: token.index, at: token.at, start: token.at, next };
  if (token.kind === 'word' && token.glued)
    return { kind: 'dynamic', splice: token.glued.value, index: token.glued.index, at: token.glued.at, start: token.at, next };
  return isIdent(token) ? { kind: 'table', table: token.value, at: token.at, next } : undefined;
}

function readTableTarget(tokens: readonly Token[], i: number): TableTarget | undefined {
  const first = tokens[i];
  if (isIdent(first) && isPunct(tokens[i + 1], '.')) {
    const third = tokens[i + 2];
    const target = third && nameTarget(third, i + 3);
    return target?.kind === 'table' ? { ...target, schema: first.value } : target;
  }
  if (first?.kind === 'splice' || first?.kind === 'id') return nameTarget(first, i + 1);
  if (first?.kind === 'word' && !FROM_STOP.has(first.value) && !NOT_TABLE.has(first.value)) return nameTarget(first, i + 1);
  return undefined;
}

function skipIfNotExists(tokens: readonly Token[], q: number): number {
  return isWord(tokens[q], 'if') && isWord(tokens[q + 1], 'not') && isWord(tokens[q + 2], 'exists') ? q + 3 : q;
}

function triggerHead(tokens: readonly Token[], create: number) {
  let slot = create + 1;
  if (isWord(tokens[slot], 'temp', 'temporary')) slot++;
  if (!isWord(tokens[slot], 'trigger')) return;
  const name = readTableTarget(tokens, skipIfNotExists(tokens, slot + 1));
  if (!name) return;
  slot = name.next;
  if (isWord(tokens[slot], 'before', 'after')) slot++;
  else if (isWord(tokens[slot], 'instead') && isWord(tokens[slot + 1], 'of')) slot += 2;
  const event = tokens[slot];
  if (!isWord(event, 'insert', 'update', 'delete')) return;
  if (isWord(event, 'update') && isWord(tokens[slot + 1], 'of')) {
    do {
      slot += 2;
      if (!isIdent(tokens[slot])) return;
    } while (isPunct(tokens[slot + 1], ','));
  }
  if (!isWord(tokens[slot + 1], 'on')) return;
  const target = readTableTarget(tokens, slot + 2);
  return target && { eventAt: event.at, target };
}

/** 只取触发器头的事件位置和作用表；WHEN 和 BEGIN 内的 SQL 仍交给正常读写扫描。 */
export function triggerHeads({ text, splices }: SqlString) {
  if (!/\btrigger\b/i.test(text)) return [];
  const tokens = tokenizeSql(text, splices);
  return tokens.flatMap((token, index) => {
    const head = isWord(token, 'create') && triggerHead(tokens, index);
    return head ? [head] : [];
  });
}

type ForeignKeyTarget = { kind: 'fixed'; name: string; at: number } | Extract<TableTarget, { kind: 'dynamic' }>;

/** DDL 的外键目标允许省略列名。返回 SQL 偏移，以及需要追到定义处的插值。 */
export function foreignKeyTargets({ text, splices }: SqlString) {
  if (!/\bREFERENCES\b/i.test(text)) return [];
  if (!/\b(?:CREATE\s+(?:TEMP(?:ORARY)?\s+)?|ALTER\s+)TABLE\b|^\s*(?:REFERENCES\b|FOREIGN\s+KEY\b)/i.test(text)) return [];
  const tokens = tokenizeSql(text, splices);
  return tokens.flatMap<ForeignKeyTarget>((token, index) => {
    if (!isWord(token, 'references')) return [];
    const target = readTableTarget(tokens, index + 1);
    if (!target) return [];
    if (target.kind === 'dynamic') return [target];
    if (!isPunct(tokens[target.next], '(')) return [{ kind: 'fixed', name: target.table, at: target.at }];
    const columns = tokens.slice(target.next + 1, matchParen(tokens, target.next));
    return columns.filter(isIdent).map((column) => ({ kind: 'fixed', name: target.table + '.' + column.value, at: target.at }));
  });
}

function createTargetAt(tokens: readonly Token[], i: number): number | undefined {
  let q = i + 1;
  if (isWord(tokens[q], 'temp', 'temporary', 'virtual')) q++;
  if (isWord(tokens[q], 'table', 'view')) return skipIfNotExists(tokens, q + 1);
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

const hitOf = (ctx: ScanCtx, target: Extract<TableTarget, { kind: 'dynamic' }>): DynamicHit => {
  const { splice, index, at, start } = target;
  return { splice, expr: ctx.str.spliceNodes[index], line: lineOfAt(ctx, at), at, start };
};

function recordWriteOrCreate(ctx: ScanCtx, kind: 'writes' | 'creates', target: TableTarget | undefined) {
  if (!target) return;
  if (target.kind === 'dynamic')
    ctx.out.dynamicMutations.push(hitOf(ctx, target));
  else ctx.out[kind].push({ table: target.table, line: lineOfAt(ctx, target.at), at: target.at });
}

function readFromItem(ctx: ScanCtx, at: number, ctes: ReadonlySet<string>, dynamic = ctx.out.dynamicReads): void {
  const { tokens } = ctx;
  if (isPunct(tokens[at], '(')) {
    const close = matchParen(tokens, at);
    if (!isWord(tokens[at + 1], 'select', 'with', 'values')) readFromClause(ctx, at + 1, close, ctes);
    return;
  }
  const target = readTableTarget(tokens, at);
  if (!target) return;
  if (target.kind === 'dynamic')
    dynamic.push(hitOf(ctx, target));
  else if (target.schema || !ctes.has(target.table))
    ctx.out.reads.push({ table: target.table, line: lineOfAt(ctx, target.at), at: target.at });
}

function readFromClause(ctx: ScanCtx, start: number, limit: number, ctes: ReadonlySet<string>): void {
  readFromItem(ctx, start, ctes);
  let depth = 0;
  for (let i = start; i < limit; i++) {
    const t = ctx.tokens[i];
    if (depth === 0 && (isPunct(t, ')') || isPunct(t, ';') || (t.kind === 'word' && SOURCE_LIST_END.has(t.value)))) break;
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
      // IN、NOT IN 后面不带括号的是表名或表值函数：SQLite 读那张表
      else if (isWord(tokens[i], 'in') && !isPunct(tokens[i + 1], '(')) readFromItem(ctx, i + 1, ctes, ctx.out.inSplices);
      else if (isWord(tokens[i], 'create')) {
        const head = triggerHead(tokens, i);
        if (head) {
          recordWriteOrCreate(ctx, 'creates', head.target);
          i = head.target.next;
          continue;
        }
        recordWriteOrCreate(ctx, 'creates', readTableTarget(tokens, createTargetAt(tokens, i) ?? -1));
      }
      else recordWriteOrCreate(ctx, 'writes', readTableTarget(tokens, writeTargetAt(tokens, i) ?? -1));
      i++;
    }
  }
}

/** headsOf：拼进来的表达式可能以哪个字开头（module-own-tables-fragments.ts 的 headsAt），认名字后半截是不是拼的用 */
export function ownSqlFacts(strings: readonly SqlString[], headsOf?: (node: ts.Expression) => readonly string[] | undefined): OwnSqlFacts {
  const out: OwnSqlFacts = { reads: [], writes: [], creates: [], dynamicReads: [], dynamicMutations: [], inSplices: [] };
  for (const str of strings) {
    const apart: Apart = (index, next) => apartFrom(headsOf?.(str.spliceNodes[index]), next);
    const ctx: ScanCtx = { tokens: tokenizeSql(str.text, str.splices, apart), str, out };
    scanTokenRange(ctx, 0, ctx.tokens.length, new Set());
  }
  return out;
}
