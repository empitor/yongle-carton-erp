// 读写库的调用点：每处交给读写库函数的 SQL 是什么。module-sql.ts 用它填旧字段 foreignSql（按原来的规则认）和检查①用的
// foreignDetails、statements（按“证明不了就报”认：任何对象的 prepare、exec 都算读写库，证明得了是正则的 exec 除外）。
import { posix } from 'node:path';
import ts from 'typescript';
import { resolve } from './module-refs.js';
import {
  bindingDeclNode,
  constantString,
  isReadOnlyObject,
  isRegexValue,
  isReassigned,
  resolveIdentifierBinding,
  unwrapValue,
} from './module-sql-bindings.js';
import { writtenSql } from './module-sql-text.js';

/** 读写库的函数和 SQL 是第几个参数：modules/core/server 的 one、many 第 3 个，count、exists 第 2 个（按引入时的原名认，改了名也认） */
export const SQL_ARG: Readonly<Record<string, number>> = { one: 2, many: 2, count: 1, exists: 1 };
const PAGE_SQL = 'pageSql';
const PAGE_SQL_FILE = 'modules/finance/server/base/query.ts';
const PAGE_SQL_SPECS = new Set([PAGE_SQL_FILE, 'modules/finance/server/base/query.js', 'modules/finance/server/base/query']);

export type ImportResolver = (from: string, spec: string) => string | null;

const normPath = (p: string) => p.replace(/\\/g, '/');

function resolvesToPageSqlFile(from: string, spec: string, resolveImport: ImportResolver): boolean {
  if (!spec.startsWith('.')) return false;
  const clean = spec.replace(/\?.*$/, '');
  if (/(?:^|\/)\.{0,2}$/.test(clean)) return false;
  const normFrom = normPath(from);
  const raw = posix.normalize(posix.join(posix.dirname(normFrom), clean));
  if (!PAGE_SQL_SPECS.has(raw)) return false;
  const target = resolveImport(normFrom, spec);
  return !!target && normPath(target) === PAGE_SQL_FILE;
}

/** 原样转交：顶层函数 fn 把自己第 param 个形参（从 0 数）交给了第 connection 个形参的 method（prepare、exec，或 one 这类读库函数） */
export type Forward = { fn: string; param: number; connection: number; method: string };

export type ForeignDetail = {
  sql: string;
  line: number;
  /** 交出去的那个实参；reader：交给的是读库函数 one、many、count、exists（不是 prepare、exec） */
  expr: ts.Expression;
  reader: boolean;
  forward?: Forward;
};

export type SqlCalls = {
  /** 旧字段 foreignSql */
  list: { sql: string; line: number }[];
  /** 交出去的 SQL 不是写出来的文字（也追不到写出来的文字） */
  details: ForeignDetail[];
  /** 交出去的 SQL 是写出来的文字（经不可变常量、?: 两边追到的也算）：每一句的那个表达式 */
  statements: ts.Expression[];
};

/** 静态可算出的成员名：x.prepare、x['prepare']、x['pre' + 'pare']、const m = 'prepare'; x[m] */
function memberName(source: ts.SourceFile, callee: ts.Expression): { target: ts.Expression; name: string } | undefined {
  if (ts.isPropertyAccessExpression(callee)) return { target: callee.expression, name: callee.name.text };
  if (ts.isElementAccessExpression(callee)) {
    const name = constantString(source, callee.argumentExpression);
    if (name !== undefined) return { target: callee.expression, name };
  }
  return undefined;
}

type CallEnv = {
  source: ts.SourceFile;
  resolveImport: ImportResolver;
  helpers: Map<string, number>;
  destructured: Map<ts.Node, Map<string, { target: ts.Expression; name: 'prepare' | 'exec' }>>;
  /** 可能指代读写库函数的标识符名快速过滤集合（跳过普通业务函数调用的词法绑定查询） */
  candidateIds: Set<string>;
  written: Set<string>;
};

type ResolvedSite = {
  at: number;
  reader: boolean;
  method: string;
  connection: ts.Expression | undefined;
  pageSql?: boolean;
  boundArgs: ts.Expression[];
  style?: 'call' | 'apply';
};

function resolveMemberCallee(env: CallEnv, member: { target: ts.Expression; name: string }, path: ReadonlySet<ts.Node>): ResolvedSite | undefined {
  if (member.name === 'call' || member.name === 'apply') {
    const inner = resolveCallee(env, member.target, path);
    return inner ? { ...inner, style: member.name } : undefined;
  }
  const target = unwrapValue(member.target);
  const ns = ts.isIdentifier(target) ? resolveIdentifierBinding(env.source, target) : undefined;
  if (ns?.kind === 'namespace-import' && Object.hasOwn(SQL_ARG, member.name))
    return { at: SQL_ARG[member.name], reader: true, method: member.name, connection: undefined, boundArgs: [] };
  if (ns?.kind === 'namespace-import' && member.name === PAGE_SQL && resolvesToPageSqlFile(env.source.fileName, ns.spec, env.resolveImport))
    return { at: 1, reader: true, method: PAGE_SQL, connection: undefined, pageSql: true, boundArgs: [] };
  if (member.name === 'prepare' || (member.name === 'exec' && !isRegexValue(env.source, target)))
    return { at: 0, reader: false, method: member.name, connection: target, boundArgs: [] };
  return undefined;
}

/** 顺着本地常量、解构、.bind 追到读写库函数（prepare/exec/one/many/count/exists/pageSql），保留预绑定实参 */
function resolveCallee(env: CallEnv, expr: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): ResolvedSite | undefined {
  const e = unwrapValue(expr);
  if (seen.has(e)) return undefined;
  const path = new Set([...seen, e]);
  if (ts.isCallExpression(e)) {
    const bound = memberName(env.source, unwrapValue(e.expression));
    if (bound?.name !== 'bind') return undefined;
    const inner = resolveCallee(env, bound.target, path);
    return inner ? { ...inner, boundArgs: [...inner.boundArgs, ...e.arguments.slice(1)] } : undefined;
  }
  if (ts.isIdentifier(e)) return resolveIdCallee(env, e, path);
  const member = memberName(env.source, e);
  return member ? resolveMemberCallee(env, member, path) : undefined;
}

function destructuredSite(env: CallEnv, b: ReturnType<typeof resolveIdentifierBinding>, name: string): ResolvedSite | undefined {
  const decl = bindingDeclNode(b);
  const hit = decl ? env.destructured.get(decl)?.get(name) : undefined;
  if (!hit || (hit.name === 'exec' && isRegexValue(env.source, hit.target))) return undefined;
  return { at: 0, reader: false, method: hit.name, connection: hit.target, boundArgs: [] };
}

function resolveIdCallee(env: CallEnv, id: ts.Identifier, path: ReadonlySet<ts.Node>): ResolvedSite | undefined {
  if (!env.candidateIds.has(id.text)) return undefined;
  const b = resolveIdentifierBinding(env.source, id);
  const destruct = destructuredSite(env, b, id.text);
  if (destruct) return destruct;
  const helperAt = b?.kind === 'import' ? env.helpers.get(id.text) : undefined;
  if (helperAt !== undefined) return { at: helperAt, reader: true, method: id.text, connection: undefined, boundArgs: [] };
  if (b?.kind === 'import' && b.imported === PAGE_SQL && resolvesToPageSqlFile(env.source.fileName, b.spec, env.resolveImport))
    return { at: 1, reader: true, method: PAGE_SQL, connection: undefined, pageSql: true, boundArgs: [] };
  if (b?.kind === 'top-fn' && id.text === PAGE_SQL && normPath(env.source.fileName) === PAGE_SQL_FILE)
    return { at: 1, reader: true, method: PAGE_SQL, connection: undefined, pageSql: true, boundArgs: [] };
  return (b?.kind === 'top-var' || b?.kind === 'local') && b.isConst && b.init ? resolveCallee(env, b.init, path) : undefined;
}

const literalPropKey = (p: ts.ObjectLiteralElementLike): string | undefined => {
  if (!ts.isPropertyAssignment(p) && !ts.isShorthandPropertyAssignment(p)) return undefined;
  return ts.isIdentifier(p.name) || ts.isStringLiteralLike(p.name) ? p.name.text : undefined;
};

const isPageSqlConfigArg = (env: CallEnv, ref: ts.Identifier): boolean => {
  let cur: ts.Node = ref;
  while (
    ts.isParenthesizedExpression(cur.parent) ||
    ts.isAsExpression(cur.parent) ||
    ts.isTypeAssertionExpression(cur.parent) ||
    ts.isSatisfiesExpression(cur.parent) ||
    ts.isNonNullExpression(cur.parent)
  )
    cur = cur.parent;
  const p = cur.parent;
  if (!ts.isCallExpression(p)) return false;
  const resolved = resolveCallee(env, p.expression);
  if (!resolved?.pageSql) return false;
  const args = effectiveArgs(resolved, p);
  return !!args && args[resolved.at] === cur;
};

/** 从对象字面量（或全程只读的本地不可变常量）取出 sql 属性的值；被改写、后面有展开或找不到时返回 undefined */
function objectSqlProp(env: CallEnv, expr: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): ts.Expression | undefined {
  const e = unwrapValue(expr);
  if (seen.has(e)) return undefined;
  if (ts.isIdentifier(e)) {
    const b = resolveIdentifierBinding(env.source, e);
    if ((b?.kind !== 'top-var' && b?.kind !== 'local') || !b.isConst || !b.init) return undefined;
    if (!isReadOnlyObject(env.source, e.text, b.decl, 1, (ref) => isPageSqlConfigArg(env, ref))) return undefined;
    return objectSqlProp(env, b.init, new Set([...seen, e]));
  }
  if (!ts.isObjectLiteralExpression(e)) return undefined;
  for (const p of [...e.properties].reverse()) {
    const key = literalPropKey(p);
    if (key === undefined) return undefined;
    if (key === 'sql') return ts.isPropertyAssignment(p) ? p.initializer : ts.isShorthandPropertyAssignment(p) ? p.name : undefined;
  }
  return undefined;
}

type Site = { at: number; reader: boolean; method: string; connection: ts.Expression | undefined; pageSql?: boolean };

/** 这是这个形参在它函数里的第几个：没默认值、函数里没给它重新赋值才算 */
function untouchedParamIndex(source: ts.SourceFile, fn: ts.SignatureDeclaration, e: ts.Expression | undefined): number {
  const id = e && unwrapValue(e);
  const b = id && ts.isIdentifier(id) ? resolveIdentifierBinding(source, id) : undefined;
  if (b?.kind !== 'param' || b.fnNode !== fn || b.param.initializer || isReassigned(source, fn, b.param)) return -1;
  return fn.parameters.indexOf(b.param);
}

/** 写出来的 SQL 文字：沿不可变常量往回追，?: 两边都追得到才算、各算一句；追不到写出来的文字是空的 */
function statementsOf(source: ts.SourceFile, expr: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): ts.Expression[] {
  const e = unwrapValue(expr);
  if (seen.has(e)) return [];
  const path = new Set([...seen, e]);
  if (ts.isConditionalExpression(e)) {
    const [yes, no] = [e.whenTrue, e.whenFalse].map((side) => statementsOf(source, side, path));
    return yes.length && no.length ? [...yes, ...no] : [];
  }
  if (writtenSql(e)) return [e];
  const b = ts.isIdentifier(e) ? resolveIdentifierBinding(source, e) : undefined;
  const held = (b?.kind === 'top-var' || b?.kind === 'local') && b.isConst ? b.init : undefined;
  return held ? statementsOf(source, held, path) : [];
}

const isAliasInit = (e: ts.Expression) =>
  ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e);

function destructuredPropName(source: ts.SourceFile, el: ts.BindingElement): string {
  const pn = el.propertyName;
  if (!pn) return ts.isIdentifier(el.name) ? el.name.text : '';
  if (ts.isIdentifier(pn) || ts.isStringLiteralLike(pn)) return pn.text;
  return ts.isComputedPropertyName(pn) ? (constantString(source, pn.expression) ?? '') : '';
}

function recordDestructured(env: CallEnv, n: ts.VariableDeclaration, pattern: ts.ObjectBindingPattern, init: ts.Expression) {
  for (const el of pattern.elements) {
    if (!ts.isIdentifier(el.name)) continue;
    const prop = destructuredPropName(env.source, el);
    if (prop !== 'prepare' && prop !== 'exec') continue;
    const map = env.destructured.get(n) ?? new Map<string, { target: ts.Expression; name: 'prepare' | 'exec' }>();
    map.set(el.name.text, { target: init, name: prop });
    env.destructured.set(n, map);
    env.candidateIds.add(el.name.text);
  }
}

function importSpecOf(n: ts.ImportSpecifier): string | undefined {
  const decl = n.parent.parent.parent;
  return ts.isImportDeclaration(decl) && ts.isStringLiteral(decl.moduleSpecifier) ? decl.moduleSpecifier.text : undefined;
}

function scanCallEnv(source: ts.SourceFile, resolveImport: ImportResolver): CallEnv {
  const isPageFile = normPath(source.fileName) === PAGE_SQL_FILE;
  const env: CallEnv = {
    source,
    resolveImport,
    helpers: new Map(),
    destructured: new Map(),
    candidateIds: new Set(isPageFile ? [PAGE_SQL] : []),
    written: new Set(),
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportSpecifier(n)) {
      const orig = (n.propertyName ?? n.name).text;
      if (Object.hasOwn(SQL_ARG, orig)) env.helpers.set(n.name.text, SQL_ARG[orig]), env.candidateIds.add(n.name.text);
      const spec = importSpecOf(n);
      if (orig === PAGE_SQL && spec && resolvesToPageSqlFile(source.fileName, spec, resolveImport)) env.candidateIds.add(n.name.text);
    } else if (ts.isVariableDeclaration(n) && n.initializer) {
      if (ts.isIdentifier(n.name)) {
        if (writtenSql(n.initializer)) env.written.add(n.name.text);
        if (isAliasInit(unwrapValue(n.initializer))) env.candidateIds.add(n.name.text);
      } else if (ts.isObjectBindingPattern(n.name)) recordDestructured(env, n, n.name, n.initializer);
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return env;
}

/** 结合 .bind 预绑定实参和 .call/.apply 取出实际传给 SQL 位置的实参 */
function effectiveArgs(resolved: ResolvedSite, call: ts.CallExpression): readonly ts.Expression[] | undefined {
  if (resolved.style === 'call') return [...resolved.boundArgs, ...call.arguments.slice(1)];
  if (resolved.style === 'apply') {
    const arr = call.arguments[1] && unwrapValue(call.arguments[1]);
    return arr && ts.isArrayLiteralExpression(arr) ? [...resolved.boundArgs, ...arr.elements] : undefined;
  }
  return [...resolved.boundArgs, ...call.arguments];
}

/** 仅按旧字段规则收 foreignSql（供 module-table-owners 快速路径用，判定与 collectSqlCalls 一字不差） */
export function collectOldForeignSql(source: ts.SourceFile): { sql: string; line: number }[] {
  const helpers = new Map<string, number>(),
    written = new Set<string>(),
    list: { sql: string; line: number }[] = [];
  const collect = (n: ts.Node): void => {
    if (ts.isImportSpecifier(n) && Object.hasOwn(SQL_ARG, (n.propertyName ?? n.name).text))
      helpers.set(n.name.text, SQL_ARG[(n.propertyName ?? n.name).text]);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && writtenSql(n.initializer)) written.add(n.name.text);
    ts.forEachChild(n, collect);
  };
  const oldSqlAt = (callee: ts.Expression) => {
    if (ts.isIdentifier(callee)) return helpers.get(callee.text);
    const onDb = ts.isPropertyAccessExpression(callee) && /\bdb$/.test(callee.expression.getText(source));
    return onDb && ['prepare', 'exec'].includes(callee.name.text) ? 0 : undefined;
  };
  const lineOf = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1;
  const check = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const oldAt = oldSqlAt(n.expression);
      const oldArg = oldAt === undefined ? undefined : n.arguments[oldAt];
      if (oldArg && !writtenSql(oldArg) && !(ts.isIdentifier(oldArg) && written.has(oldArg.text)))
        list.push({ sql: oldArg.getText(source), line: lineOf(oldArg) });
    }
    ts.forEachChild(n, check);
  };
  collect(source);
  check(source);
  return list;
}

export function collectSqlCalls(source: ts.SourceFile, resolveImport: ImportResolver = resolve): SqlCalls {
  const env = scanCallEnv(source, resolveImport);
  const calls: SqlCalls = { list: [], details: [], statements: [] };
  /** 旧字段的认法：引进来的读库函数，名字以 db 结尾的对象的 prepare、exec */
  const oldSqlAt = (callee: ts.Expression) => {
    if (ts.isIdentifier(callee)) return env.helpers.get(callee.text);
    const onDb = ts.isPropertyAccessExpression(callee) && /\bdb$/.test(callee.expression.getText(source));
    return onDb && ['prepare', 'exec'].includes(callee.name.text) ? 0 : undefined;
  };
  const forwardOf = (site: Site, arg: ts.Expression): Forward | undefined => {
    const b = ts.isIdentifier(arg) ? resolveIdentifierBinding(source, arg) : undefined;
    if (b?.kind !== 'param' || !b.isTopFn || !b.fnName) return undefined;
    const param = untouchedParamIndex(source, b.fnNode, arg);
    const connection = untouchedParamIndex(source, b.fnNode, site.connection);
    return param < 0 || connection < 0 ? undefined : { fn: b.fnName, param, connection, method: site.method };
  };
  const lineOf = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1;
  const checkCall = (call: ts.CallExpression): void => {
    const oldAt = oldSqlAt(call.expression);
    const oldArg = oldAt === undefined ? undefined : call.arguments[oldAt];
    if (oldArg && !writtenSql(oldArg) && !(ts.isIdentifier(oldArg) && env.written.has(oldArg.text)))
      calls.list.push({ sql: oldArg.getText(source), line: lineOf(oldArg) });
    const resolved = resolveCallee(env, call.expression);
    if (!resolved) return;
    const args = effectiveArgs(resolved, call);
    if (!args) {
      const arg = call.arguments[1] ?? call;
      calls.details.push({ sql: arg.getText(source), line: lineOf(arg), expr: arg, reader: resolved.reader });
      return;
    }
    const site: Site = {
      at: resolved.at,
      reader: resolved.reader,
      method: resolved.method,
      connection: resolved.connection ?? args[0],
      pageSql: resolved.pageSql,
    };
    const rawArg = args.slice(0, site.at + 1).find(ts.isSpreadElement) ?? args[site.at];
    if (!rawArg) return;
    const arg = site.pageSql && !ts.isSpreadElement(rawArg) ? (objectSqlProp(env, rawArg) ?? rawArg) : rawArg;
    const statements = ts.isSpreadElement(arg) || (site.pageSql && arg === rawArg) ? [] : [...new Set(statementsOf(source, arg))];
    if (statements.length) calls.statements.push(...statements);
    else calls.details.push({ sql: arg.getText(source), line: lineOf(arg), expr: arg, reader: site.reader, forward: forwardOf(site, arg) });
  };
  const check = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) checkCall(n);
    ts.forEachChild(n, check);
  };
  check(source);
  return calls;
}
