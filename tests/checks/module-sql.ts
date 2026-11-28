// 服务端代码里的 SQL 解析：取出每个文件读、写、建的表名，拼出来的表名位置，以及不是本文件写出来的 SQL。
// module-table-owners.test.ts（按现状查写权限和逆向读）与 module-own-tables.ts（按终态查“读也只由主人”）共用这一份。
// 旧字段（writes、dynamicWrites、reads、dynamicReads、foreignSql、creates）判定规则和挪出之前一字不差，
// 只按 TypeScript 的 UTF-16 偏移把匹配位置算到源码真实行号；strings、foreignDetails、source 供检查①做词法与符号证明。
import { existsSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import ts from 'typescript';
import { resolve, scriptKind } from './module-refs.js';

/**
 * 财务里 FROM、JOIN 后表名位置是拼进来的，但拼的是财务自己的 SQL 片段（片段的文字也在财务文件里，同样受查）
 * 或类型只收 fin_ 表的表名：按“哪个文件拼的什么”登记在这里，module-table-owners 和 module-own-tables 共用。
 */
export const financeDynamicReads: { file: string; splice: string; why: string }[] = [
  { file: 'server/finance/base/query.ts', splice: 'table', why: 'row() 按编号取财务表的一行：表名参数的类型 FinanceIdTable 只收 fin_ 开头、有 id 列的表，业务表编译不过' },
  { file: 'server/finance/parties/deposits-interest.ts', splice: 'effectiveInterest', why: '本文件的 SQL 片段：有效的压款利息（fin_ 表）' },
  { file: 'server/finance/parties/obligation-sql.ts', splice: 'allocations', why: '本文件的 SQL 片段：往来的核销（fin_ 表）' },
  { file: 'server/finance/cash/invoice-matching.ts', splice: 'snapshotLines', why: 'events/source-snapshot.ts 的片段：事件快照明细的 json_each' },
  { file: 'server/finance/reports/overview.ts', splice: 'snapshotLines', why: 'events/source-snapshot.ts 的片段：事件快照明细的 json_each' },
];

export type SqlString = { text: string; line: number; lines: number[]; splices: string[]; spliceNodes: ts.Expression[] };
export type ForeignDetail = { sql: string; line: number; topFn?: string; ownParam?: string };

export type Facts = {
  writes: { table: string; line: number }[];
  dynamicWrites: number[];
  reads: { table: string; line: number }[];
  dynamicReads: { splice: string; line: number }[];
  foreignSql: { sql: string; line: number }[];
  creates: string[];
  foreignDetails: ForeignDetail[];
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

export const spliceIndex = (sql: string, at: number) => sql.slice(0, sql.indexOf('\u0001', at)).split('\u0001').length - 1;
export const spliceAt = (sql: string, at: number, splices: readonly string[]) => splices[spliceIndex(sql, at)] ?? '?';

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

const isPlus = (n: ts.Node): n is ts.BinaryExpression =>
  ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken;
/** 字符串的 .concat(…)：接在本文件写出来的 SQL 文字后面的才算（数组的 concat 不算） */
const isConcat = (n: ts.Node): n is ts.CallExpression & { expression: ts.PropertyAccessExpression } =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  n.expression.name.text === 'concat' &&
  writtenSql(n.expression.expression);

/** 本文件里写出来的 SQL 文字：字面量、模板、+ 拼接（有一段是写出来的）、字符串的 concat、两边都是这些的 ?: */
export function writtenSql(n: ts.Expression): boolean {
  if (ts.isParenthesizedExpression(n)) return writtenSql(n.expression);
  if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) return true;
  if (isPlus(n)) return writtenSql(n.left) || writtenSql(n.right);
  if (ts.isConditionalExpression(n)) return writtenSql(n.whenTrue) && writtenSql(n.whenFalse);
  return isConcat(n);
}

// ---- 标识符词法作用域绑定（供 foreignSqlExceptions、financeDynamicReads 证明、跨模块 SQL 片段检查共用） ----

export type ResolvedBinding =
  | { kind: 'param'; fnNode: ts.SignatureDeclaration; fnName?: string; param: ts.ParameterDeclaration; isTopFn: boolean }
  | { kind: 'local' }
  | { kind: 'import'; imported: string; local: string; spec: string }
  | { kind: 'namespace-import'; local: string; spec: string }
  | { kind: 'top-var'; isConst: boolean; exported: boolean; init?: ts.Expression }
  | { kind: 'top-fn'; exported: boolean; fnNode: ts.FunctionDeclaration };

const bindingHasName = (name: ts.BindingName, target: string): boolean =>
  ts.isIdentifier(name) ? name.text === target : name.elements.some((e) => ts.isBindingElement(e) && bindingHasName(e.name, target));

const hasModifier = (n: ts.Node, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(n) && (ts.getModifiers(n) ?? []).some((m) => m.kind === kind);

function functionNameOf(fn: ts.SignatureDeclaration): { name?: string; isTop: boolean } {
  if (ts.isFunctionDeclaration(fn)) return { name: fn.name?.text, isTop: ts.isSourceFile(fn.parent) };
  if (ts.isVariableDeclaration(fn.parent) && ts.isIdentifier(fn.parent.name)) {
    const stmt = fn.parent.parent.parent;
    return { name: fn.parent.name.text, isTop: ts.isVariableStatement(stmt) && ts.isSourceFile(stmt.parent) };
  }
  return { isTop: false };
}

function statementDeclares(s: ts.Statement, target: string): boolean {
  if (ts.isVariableStatement(s)) return s.declarationList.declarations.some((d) => bindingHasName(d.name, target));
  if ((ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s)) && s.name?.text === target) return true;
  return false;
}

function topBindingInSource(source: ts.SourceFile, target: string): ResolvedBinding | undefined {
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s) && ts.isStringLiteral(s.moduleSpecifier) && s.importClause) {
      const spec = s.moduleSpecifier.text;
      if (s.importClause.name?.text === target) return { kind: 'import', imported: 'default', local: target, spec };
      const nb = s.importClause.namedBindings;
      if (nb && ts.isNamespaceImport(nb) && nb.name.text === target) return { kind: 'namespace-import', local: target, spec };
      if (nb && ts.isNamedImports(nb)) {
        const hit = nb.elements.find((e) => e.name.text === target);
        if (hit) return { kind: 'import', imported: (hit.propertyName ?? hit.name).text, local: target, spec };
      }
    } else if (ts.isVariableStatement(s)) {
      const hit = s.declarationList.declarations.find((d) => ts.isIdentifier(d.name) && d.name.text === target);
      if (hit) {
        const isConst = !!(ts.getCombinedNodeFlags(s.declarationList) & ts.NodeFlags.Const);
        return { kind: 'top-var', isConst, exported: hasModifier(s, ts.SyntaxKind.ExportKeyword), init: hit.initializer };
      }
    } else if (ts.isFunctionDeclaration(s) && s.name?.text === target) {
      return { kind: 'top-fn', exported: hasModifier(s, ts.SyntaxKind.ExportKeyword), fnNode: s };
    }
  }
  return undefined;
}

/** 解析标识符 id 在 source 里的真实词法绑定（考虑局部块和内层参数遮蔽） */
export function resolveIdentifierBinding(source: ts.SourceFile, id: ts.Identifier): ResolvedBinding | undefined {
  const target = id.text;
  for (let cur: ts.Node | undefined = id.parent; cur && !ts.isSourceFile(cur); cur = cur.parent) {
    if (ts.isFunctionLike(cur)) {
      const param = cur.parameters.find((p) => bindingHasName(p.name, target));
      if (param) {
        const info = functionNameOf(cur);
        return { kind: 'param', fnNode: cur, fnName: info.name, param, isTopFn: info.isTop };
      }
    } else if (ts.isBlock(cur) && cur.statements.some((s) => statementDeclares(s, target))) {
      return { kind: 'local' };
    } else if ((ts.isForStatement(cur) || ts.isForOfStatement(cur) || ts.isForInStatement(cur)) && cur.initializer) {
      if (ts.isVariableDeclarationList(cur.initializer) && cur.initializer.declarations.some((d) => bindingHasName(d.name, target)))
        return { kind: 'local' };
    } else if (ts.isCatchClause(cur) && cur.variableDeclaration && bindingHasName(cur.variableDeclaration.name, target)) {
      return { kind: 'local' };
    }
  }
  return topBindingInSource(source, target);
}

/** 本文件是否把 FinanceIdTable 定义成只收 `fin_${string}` 模板键的类型，且 param 受它约束 */
export function isFinanceIdTableParam(source: ts.SourceFile, param: ts.ParameterDeclaration, fn: ts.SignatureDeclaration): boolean {
  if (!ts.isIdentifier(param.name) || !param.type) return false;
  const typeText = param.type.getText(source);
  const constrained =
    typeText === 'FinanceIdTable' ||
    (fn.typeParameters ?? []).some((tp) => tp.name.text === typeText && tp.constraint?.getText(source) === 'FinanceIdTable');
  if (!constrained) return false;
  const alias = source.statements.find((s): s is ts.TypeAliasDeclaration => ts.isTypeAliasDeclaration(s) && s.name.text === 'FinanceIdTable');
  if (!alias) return false;
  const body = alias.type.getText(source);
  return body.includes('`fin_${string}`') && !/\b(?:string|any|unknown)\b/.test(body.replaceAll('`fin_${string}`', ''));
}

function findNamedExportHit(source: ts.SourceFile, exportedName: string) {
  for (const s of source.statements) {
    if (!ts.isExportDeclaration(s) || !s.exportClause || !ts.isNamedExports(s.exportClause)) continue;
    const hit = s.exportClause.elements.find((e) => e.name.text === exportedName);
    if (!hit) continue;
    const spec = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;
    return { targetName: (hit.propertyName ?? hit.name).text, spec };
  }
  return undefined;
}

/** 取出本文件导出名 exportedName 对应的顶层定义（支持 const x = …; export { x } / export { x as y }） */
export function findExportedValueExpr(source: ts.SourceFile, exportedName: string): { expr?: ts.Expression; reexportSpec?: string; reexportName?: string } {
  const named = findNamedExportHit(source, exportedName);
  if (named?.spec) return { reexportSpec: named.spec, reexportName: named.targetName };
  const b = topBindingInSource(source, named?.targetName ?? exportedName);
  const ok = !!named || (b?.kind === 'top-var' || b?.kind === 'top-fn' ? b.exported : false);
  if (!ok || !b) return {};
  if (b.kind === 'top-var' && b.isConst) return { expr: b.init };
  return b.kind === 'top-fn' ? { expr: functionReturnExpr(b.fnNode) } : {};
}

export function functionReturnExpr(fn: ts.FunctionLikeDeclaration): ts.Expression | undefined {
  if (!fn.body) return undefined;
  if (!ts.isBlock(fn.body)) return fn.body;
  if (fn.body.statements.length === 1 && ts.isReturnStatement(fn.body.statements[0])) return fn.body.statements[0].expression;
  return undefined;
}

export const unwrapCallableBody = (e: ts.Expression | undefined): ts.Expression | undefined =>
  e && (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) ? functionReturnExpr(e) : e;

export const unwrapParens = (e: ts.Expression): ts.Expression => (ts.isParenthesizedExpression(e) ? unwrapParens(e.expression) : e);

/** 插值表达式若指向静态 import 进来的名字（含 ns.prop 和 fn() 调用），返回标签、模块说明符与对方导出名 */
export function spliceImportTarget(
  source: ts.SourceFile,
  expr: ts.Expression,
): { label: string; spec: string; exported: string } | undefined {
  const e = unwrapParens(expr);
  const target = ts.isCallExpression(e) ? unwrapParens(e.expression) : e;
  if (ts.isIdentifier(target)) {
    const b = resolveIdentifierBinding(source, target);
    return b?.kind === 'import' ? { label: target.text, spec: b.spec, exported: b.imported } : undefined;
  }
  if (ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression)) {
    const b = resolveIdentifierBinding(source, target.expression);
    if (b?.kind === 'namespace-import')
      return { label: `${target.expression.text}.${target.name.text}`, spec: b.spec, exported: target.name.text };
  }
  return undefined;
}

export function makeFileLoader(readFile?: (file: string) => string | undefined) {
  const virtualFacts = new Map<string, Facts>();
  const getFacts = (f: string): Facts | undefined => {
    if (readFile) {
      const text = readFile(f);
      if (text === undefined) return existsSync(f) ? sqlFacts(f) : undefined;
      let hit = virtualFacts.get(f);
      if (!hit) virtualFacts.set(f, (hit = sqlFacts(f, text)));
      return hit;
    }
    return existsSync(f) ? sqlFacts(f) : undefined;
  };
  const resolveImport = (from: string, spec: string): string | null => {
    if (!spec.startsWith('.')) return null;
    if (readFile) {
      const raw = posix.normalize(posix.join(posix.dirname(from), spec.replace(/\?.*$/, ''))).replace(/\/$/, '');
      const stem = raw.replace(/\.(js|mjs|cjs|jsx)$/, '');
      for (const c of [raw, stem + '.ts', stem + '.mts', raw + '.ts', raw + '/index.ts'])
        if (readFile(c) !== undefined) return c;
    }
    return resolve(from, spec);
  };
  return { getFacts, resolveImport };
}

export type FileLoader = ReturnType<typeof makeFileLoader>;

/** 顺着 export { x } from / export * from 追到最终定义导出名 exportedName 的文件和值表达式 */
export function traceExportOrigin(
  file: string,
  exportedName: string,
  loader: FileLoader,
  seen = new Set<string>(),
): { file: string; facts: Facts; expr: ts.Expression } | undefined {
  if (seen.has(file + ':' + exportedName)) return undefined;
  seen.add(file + ':' + exportedName);
  const facts = loader.getFacts(file);
  if (!facts) return undefined;
  const direct = findExportedValueExpr(facts.source, exportedName);
  if (direct.expr) return { file, facts, expr: direct.expr };
  if (direct.reexportSpec && direct.reexportName) {
    const next = loader.resolveImport(file, direct.reexportSpec);
    return next ? traceExportOrigin(next, direct.reexportName, loader, seen) : undefined;
  }
  for (const s of facts.source.statements) {
    if (!ts.isExportDeclaration(s) || s.exportClause || !s.moduleSpecifier || !ts.isStringLiteral(s.moduleSpecifier)) continue;
    const next = loader.resolveImport(file, s.moduleSpecifier.text);
    const found = next ? traceExportOrigin(next, exportedName, loader, seen) : undefined;
    if (found) return found;
  }
  return undefined;
}

// ---- 外部 SQL 识别（保留旧 foreignSql 结构，另附顶层转发函数参数详情） ----

/** 读写库的函数和 SQL 是第几个参数：server/core 的 one、many 第 3 个，count、exists 第 2 个（按引入时的原名认，改了名也认） */
const SQL_ARG: Record<string, number> = { one: 2, many: 2, count: 1, exists: 1 };

function collectForeignSql(source: ts.SourceFile): { list: Facts['foreignSql']; details: ForeignDetail[] } {
  const helpers = new Map<string, number>(),
    written = new Set<string>(),
    list: Facts['foreignSql'] = [],
    details: ForeignDetail[] = [];
  const collect = (n: ts.Node): void => {
    if (ts.isImportSpecifier(n) && Object.hasOwn(SQL_ARG, (n.propertyName ?? n.name).text))
      helpers.set(n.name.text, SQL_ARG[(n.propertyName ?? n.name).text]);
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && writtenSql(n.initializer))
      written.add(n.name.text);
    ts.forEachChild(n, collect);
  };
  const sqlAt = (callee: ts.Expression) => {
    if (ts.isIdentifier(callee)) return helpers.get(callee.text);
    const onDb = ts.isPropertyAccessExpression(callee) && /\bdb$/.test(callee.expression.getText(source));
    return onDb && ['prepare', 'exec'].includes(callee.name.text) ? 0 : undefined;
  };
  const check = (n: ts.Node): void => {
    const at = ts.isCallExpression(n) ? sqlAt(n.expression) : undefined;
    const arg = at === undefined || !ts.isCallExpression(n) ? undefined : n.arguments[at];
    if (arg && !writtenSql(arg) && !(ts.isIdentifier(arg) && written.has(arg.text))) {
      const sql = arg.getText(source);
      const line = source.getLineAndCharacterOfPosition(arg.getStart(source)).line + 1;
      list.push({ sql, line });
      const argId = ts.isIdentifier(arg) ? arg : undefined;
      const b = argId ? resolveIdentifierBinding(source, argId) : undefined;
      const forward = argId && b?.kind === 'param' && b.isTopFn && b.fnName && ts.isIdentifier(b.param.name) && b.param.name.text === argId.text;
      details.push({ sql, line, ...(forward ? { topFn: b.fnName, ownParam: argId.text } : {}) });
    }
    ts.forEachChild(n, check);
  };
  collect(source);
  check(source);
  return { list, details };
}


// ---- UTF-16 偏移行号映射与字符串合成 ----

function escapeUnitsAndStep(raw: string, i: number): { units: number; step: number; lineBreak: boolean } {
  const next = raw[i + 1];
  if (next === '\r' || next === '\n') return { units: 0, step: next === '\r' && raw[i + 2] === '\n' ? 3 : 2, lineBreak: true };
  if (next === 'u' && raw[i + 2] === '{') {
    const close = raw.indexOf('}', i + 3);
    if (close > i + 3) {
      const cp = Number.parseInt(raw.slice(i + 3, close), 16);
      return { units: cp > 0xffff ? 2 : 1, step: close - i + 1, lineBreak: false };
    }
  }
  if (next === 'u') return { units: 1, step: 6, lineBreak: false };
  if (next === 'x') return { units: 1, step: 4, lineBreak: false };
  return { units: 1, step: 2, lineBreak: false };
}

/** 按 TypeScript 的 UTF-16 编码单元逐位映射源码行号（表情等代理对占 2 个 UTF-16 单元，行号不偏移） */
function literalCharLines(source: ts.SourceFile, node: ts.LiteralLikeNode): number[] {
  let line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const endTrim = ts.isTemplateHead(node) || ts.isTemplateMiddle(node) ? 2 : 1;
  const raw = source.text.slice(node.getStart(source) + 1, node.getEnd() - endTrim);
  if (!raw.includes('\n') && !raw.includes('\r')) return Array<number>(node.text.length).fill(line);
  const out: number[] = [];
  if (!raw.includes('\\')) {
    for (let i = 0; i < node.text.length; i++) {
      out.push(line);
      if (node.text[i] === '\n') line++;
    }
    return out;
  }
  for (let i = 0; i < raw.length; ) {
    if (raw[i] === '\\') {
      const esc = escapeUnitsAndStep(raw, i);
      for (let u = 0; u < esc.units; u++) out.push(line);
      if (esc.lineBreak) line++;
      i += esc.step;
    } else if (raw[i] === '\r' || raw[i] === '\n') {
      out.push(line++);
      i += raw[i] === '\r' && raw[i + 1] === '\n' ? 2 : 1;
    } else {
      out.push(line);
      i++;
    }
  }
  while (out.length < node.text.length) out.push(line);
  return out.slice(0, node.text.length);
}

/** 把单个表达式合成一段 SqlString（collectStrings 和片段证明共用） */
export function buildSqlString(source: ts.SourceFile, expr: ts.Expression): SqlString {
  const lineOf = (n: ts.Node) => source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1;
  const spliceName = (e: ts.Node) => /^[\w.$]+/.exec(e.getText(source))?.[0] ?? '?';
  const parts: string[] = [],
    lines: number[] = [],
    rest: ts.Expression[] = [];
  const pushLit = (node: ts.LiteralLikeNode) => {
    parts.push(node.text);
    for (const l of literalCharLines(source, node)) lines.push(l);
  };
  const pushTpl = (n: ts.TemplateExpression) => {
    pushLit(n.head);
    for (const span of n.templateSpans) {
      parts.push('\u0001');
      lines.push(lineOf(span.expression));
      rest.push(span.expression);
      pushLit(span.literal);
    }
  };
  const chain = (n: ts.Expression): void => {
    if (isPlus(n)) chain(n.left), chain(n.right);
    else if (isConcat(n)) [n.expression.expression, ...n.arguments].forEach(chain);
    else if (ts.isParenthesizedExpression(n) && (isPlus(n.expression) || isConcat(n.expression))) chain(n.expression);
    else if (ts.isStringLiteralLike(n)) pushLit(n);
    else if (ts.isTemplateExpression(n)) pushTpl(n);
    else parts.push('\u0001'), lines.push(lineOf(n)), rest.push(n);
  };
  if (isPlus(expr) || isConcat(expr)) chain(expr);
  else if (ts.isStringLiteralLike(expr)) pushLit(expr);
  else if (ts.isTemplateExpression(expr)) pushTpl(expr);
  else parts.push('\u0001'), lines.push(lineOf(expr)), rest.push(expr);
  return { text: parts.join(''), line: lineOf(expr), lines, splices: rest.map(spliceName), spliceNodes: rest };
}

function collectStrings(source: ts.SourceFile): SqlString[] {
  const strings: SqlString[] = [];
  const visit = (n: ts.Node): void => {
    if (isPlus(n) || isConcat(n)) {
      const built = buildSqlString(source, n);
      strings.push(built);
      return built.spliceNodes.forEach(visit);
    }
    if (ts.isStringLiteralLike(n) || ts.isTemplateExpression(n)) strings.push(buildSqlString(source, n));
    ts.forEachChild(n, visit);
  };
  visit(source);
  return strings;
}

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

export function sqlFacts(f: string, text?: string): Facts {
  const cached = text === undefined ? factsCache.get(f) : undefined;
  if (cached) return cached;
  const source = ts.createSourceFile(f, text ?? readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true, scriptKind(f));
  const strings = collectStrings(source);
  const foreign = collectForeignSql(source);
  const facts: Facts = {
    writes: [],
    dynamicWrites: [],
    reads: [],
    dynamicReads: [],
    foreignSql: foreign.list,
    creates: [],
    foreignDetails: foreign.details,
    strings,
    source,
  };
  for (const s of strings) {
    const lineAt = (at: number) => s.lines[at] ?? s.line;
    for (const m of s.text.matchAll(OLD_WRITE_RE))
      if (!NOT_TABLE.has(m[1].toLowerCase()))
        facts.writes.push({ table: m[1].toLowerCase(), line: lineAt(m.index + m[0].length - m[1].length) });
    const dynWrite = OLD_DYN_WRITE_RE.exec(s.text);
    if (dynWrite) facts.dynamicWrites.push(lineAt(s.text.indexOf('\u0001', dynWrite.index)));
    const read = sqlReads(s.text, s.splices);
    for (const r of read.tables) facts.reads.push({ table: r.table, line: lineAt(r.at) });
    for (const d of read.dynamic) facts.dynamicReads.push({ splice: d.splice, line: lineAt(d.at) });
    for (const m of s.text.matchAll(OLD_CREATE_RE)) facts.creates.push(m[1].toLowerCase());
  }
  if (text === undefined) factsCache.set(f, facts);
  return facts;
}
