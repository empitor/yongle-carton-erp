// 一个拼进 SQL 的表达式能还原成哪几种文字：顺着不可变常量（跨模块的也算，经导入、对象字面量的属性）、不可变别名、
// 本模块的片段函数和实参往下找，?: 两边都算（条件是实参给定的 true、false 时只走那一边）；字面常量的算式（+ - *、字符串相接）、
// xs.map(() => 文字).join(文字) 这种只看个数的重复也算。共用 CHECK 只在建表时展开可静态证明的列名。
// 形参、let、var、其它模块的其余函数、追不到底的都还原不出来，
// 有一处还原不出来就整个没有。module-own-tables-statement.ts 拼整句时用。
import ts from 'typescript';
import { finalModuleOf } from './module-map.js';
import { financeIdTables } from './module-own-tables-finance.js';
import { isSchemaDdlSplice, sharedSchemaCheck } from './module-own-tables-schema-checks.js';
import type { Facts, FileLoader } from './module-sql.js';
import {
  bindingDeclNode,
  functionReturnExpr,
  isReadOnlyObject,
  isUntouchedArray,
  resolveIdentifierBinding,
  spliceImportTarget,
  traceExportOrigin,
  typeDeclaration,
  unwrapValue,
} from './module-sql-bindings.js';
import { buildSqlString, writtenSql } from './module-sql-text.js';

/** 还原出来的一种文字；cuts 是里面每处拼接的起止位置，repeated 标记这是 map().join() 为检查接缝而复制两份的候选 */
export type Piece = { text: string; cuts: number[]; repeated?: boolean };
/** 组合比这还多就当还原不出来 */
export const MAX_VARIANTS = 64;

export const literal = (text: string): Piece => ({ text, cuts: [] });
export const join = (a: Piece, b: Piece): Piece => ({
  text: a.text + b.text,
  cuts: [...a.cuts, ...b.cuts.map((cut) => cut + a.text.length)],
});
/** 拼进去的一段：两头都记成拼接处 */
export const spliced = (p: Piece): Piece => ({ text: p.text, cuts: [0, ...p.cuts, p.text.length] });

/** module：拼接处的终态模块，片段函数只认它自己的；args：正在展开的片段函数这次收到的实参；seen：展开中的，绕回来不算 */
type Scope = {
  file: string;
  facts: Facts;
  loader: FileLoader;
  module: string | undefined;
  args: ReadonlyMap<ts.ParameterDeclaration, Argument>;
  seen: ReadonlySet<ts.Node>;
  allowSharedChecks?: true;
};
type Argument = { expr: ts.Expression; scope: Scope };
type Definition = { file: string; facts: Facts; expr?: ts.Expression; fn?: ts.FunctionLikeDeclaration; name?: string; decl?: ts.Node };

function asDefinition(at: { file: string; facts: Facts; name?: string; decl?: ts.Node }, value: ts.Expression): Definition {
  const e = unwrapValue(value);
  return ts.isArrowFunction(e) || ts.isFunctionExpression(e) ? { ...at, fn: e } : { ...at, expr: e };
}

function importedDefinition(scope: Scope, ref: ts.Expression): Definition | undefined {
  const imported = spliceImportTarget(scope.facts.source, ref);
  const target = imported && scope.loader.resolveImport(scope.file, imported.spec);
  const origin = imported && target ? traceExportOrigin(target, imported.exported, scope.loader) : undefined;
  if (!origin) return undefined;
  const from = { file: origin.file, facts: origin.facts };
  if (origin.fn) return { ...from, fn: origin.fn };
  const name = origin.decl && ts.isIdentifier(origin.decl.name) ? origin.decl.name.text : undefined;
  return asDefinition({ ...from, name, decl: origin.decl }, origin.expr);
}

/** 名字指向的定义：当前文件的 const（顶层或函数里的）、顶层函数，或导入的（ns.名字 也算） */
function anyDefinition(scope: Scope, ref: ts.Expression): Definition | undefined {
  const here = { file: scope.file, facts: scope.facts };
  const b = ts.isIdentifier(ref) ? resolveIdentifierBinding(scope.facts.source, ref) : undefined;
  if (b?.kind === 'top-fn') return { ...here, fn: b.fnNode };
  if (b?.kind === 'top-var' || b?.kind === 'local') {
    const name = ts.isIdentifier(ref) ? ref.text : undefined;
    return b.isConst && b.init ? asDefinition({ ...here, name, decl: b.decl }, b.init) : undefined;
  }
  return !b || b.kind === 'import' ? importedDefinition(scope, ref) : undefined;
}

/** 常量跨模块也追；函数只认拼接处本模块的（别的模块的函数、它调用出来的结果不算证明） */
function definitionOf(scope: Scope, ref: ts.Expression): Definition | undefined {
  const def = anyDefinition(scope, ref);
  return def?.fn && finalModuleOf(def.file)?.name !== scope.module ? undefined : def;
}

/** 取属性：x.名字、x['名字']（不是命名空间导入的 ns.名字） */
function memberOf(scope: Scope, e: ts.Expression): { target: ts.Expression; name: string } | undefined {
  if (ts.isPropertyAccessExpression(e)) {
    const ns = ts.isIdentifier(e.expression) ? resolveIdentifierBinding(scope.facts.source, e.expression) : undefined;
    return ns?.kind === 'namespace-import' ? undefined : { target: e.expression, name: e.name.text };
  }
  return ts.isElementAccessExpression(e) && ts.isStringLiteralLike(e.argumentExpression)
    ? { target: e.expression, name: e.argumentExpression.text }
    : undefined;
}

const keyOf = (name: ts.PropertyName) => (ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name) ? name.text : undefined);

/** 对象字面量里这个属性的值：取最后写的那个；它后面还有展开、算出来的名字、同名的方法或访问器（可能把值盖掉），就说不准 */
function propertyOf(owner: Argument, name: string): Argument | undefined {
  const obj = unwrapValue(owner.expr);
  if (!ts.isObjectLiteralExpression(obj)) return undefined;
  for (const p of [...obj.properties].reverse()) {
    const key = ts.isSpreadAssignment(p) ? undefined : keyOf(p.name);
    if (key === undefined) return undefined;
    if (key !== name) continue;
    if (ts.isPropertyAssignment(p)) return { expr: p.initializer, scope: owner.scope };
    return ts.isShorthandPropertyAssignment(p) ? { expr: p.name, scope: owner.scope } : undefined;
  }
  return undefined;
}

function expand(scope: Scope, expr: ts.Expression): Piece[] | undefined {
  const e = unwrapValue(expr);
  if (ts.isConditionalExpression(e)) return expandChoice(scope, e);
  if (isArithmetic(e)) {
    const value = constantValue(scope, e);
    return value === undefined ? undefined : [literal(String(value))];
  }
  const repeat = repeatParts(scope, e);
  if (repeat) return expandRepeat(scope, repeat);
  if (ts.isCallExpression(e)) return expandCall(scope, e);
  if (ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return expandName(scope, e);
  return expandText(scope, e);
}

const ARITHMETIC = new Set([ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken]);

/** 数、带正负号的数、+ - * 算式（+ 两边都不是写出来的文字时；有写出来的文字的按拼接还原） */
const isArithmetic = (e: ts.Expression) =>
  ts.isNumericLiteral(e) ||
  ts.isPrefixUnaryExpression(e) ||
  (ts.isBinaryExpression(e) && ARITHMETIC.has(e.operatorToken.kind) && !writtenSql(e));

type Constant = string | number;

/** 一处算式：+ 有一边是文字就是相接，- * 两边得是数 */
function calculate(operator: ts.SyntaxKind, a: Constant | undefined, b: Constant | undefined): Constant | undefined {
  if (a === undefined || b === undefined) return undefined;
  if (operator === ts.SyntaxKind.PlusToken) return typeof a === 'string' || typeof b === 'string' ? `${a}${b}` : a + b;
  if (typeof a !== 'number' || typeof b !== 'number') return undefined;
  return operator === ts.SyntaxKind.MinusToken ? a - b : a * b;
}

/** 字面常量算出来的值：数、文字、正负号、+ - *，名字和属性顺着不可变常量找；别的算不出 */
function constantValue(scope: Scope, expr: ts.Expression): Constant | undefined {
  const e = unwrapValue(expr);
  if (ts.isNumericLiteral(e)) return Number(e.text);
  if (ts.isStringLiteralLike(e)) return e.text;
  if (ts.isPrefixUnaryExpression(e)) {
    const v = constantValue(scope, e.operand);
    const sign = { [ts.SyntaxKind.MinusToken]: -1, [ts.SyntaxKind.PlusToken]: 1 }[e.operator as number];
    return typeof v === 'number' && sign ? sign * v : undefined;
  }
  if (ts.isBinaryExpression(e) && ARITHMETIC.has(e.operatorToken.kind))
    return calculate(e.operatorToken.kind, constantValue(scope, e.left), constantValue(scope, e.right));
  const named = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e);
  const next = named ? enterName(scope, e) : undefined;
  return next && constantValue(next.scope, next.expr);
}

const ARRAY_STATIC = new Map([
  ['Array', new Set(['from', 'of'])],
  ['Object', new Set(['keys', 'values', 'entries'])],
]);
const ARRAY_CHAIN = new Set(['slice', 'filter', 'map', 'flatMap', 'concat', 'sort', 'toSorted', 'reverse']);

/** 显式数组/元组类型写法：T[]、readonly T[]、全局 Array<T> / ReadonlyArray<T>（没被同名类型遮蔽）、[…] */
function isArrayTypeNode(source: ts.SourceFile, t: ts.TypeNode | undefined): boolean {
  if (!t) return false;
  if (ts.isParenthesizedTypeNode(t)) return isArrayTypeNode(source, t.type);
  if (ts.isTypeOperatorNode(t) && t.operator === ts.SyntaxKind.ReadonlyKeyword) return isArrayTypeNode(source, t.type);
  if (ts.isArrayTypeNode(t) || ts.isTupleTypeNode(t)) return true;
  if (ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName)) {
    const n = t.typeName.text;
    return (n === 'Array' || n === 'ReadonlyArray') && !typeDeclaration(t.typeName, n);
  }
  return false;
}

const CORE_SQL_FILE = 'modules/core/server/storage/sqlite/sql.ts';

function isCoreManyCall(scope: Scope, callee: ts.Identifier): boolean {
  const b = resolveIdentifierBinding(scope.facts.source, callee);
  if (b?.kind !== 'import' || b.imported !== 'many') return false;
  const target = scope.loader.resolveImport(scope.file, b.spec);
  const origin = target ? traceExportOrigin(target, 'many', scope.loader) : undefined;
  return origin?.file === CORE_SQL_FILE;
}

function isProvenArrayCall(scope: Scope, e: ts.CallExpression, path: ReadonlySet<ts.Node>): boolean {
  const callee = unwrapValue(e.expression);
  if (ts.isIdentifier(callee)) return isCoreManyCall(scope, callee);
  if (!ts.isPropertyAccessExpression(callee)) return false;
  const recv = unwrapValue(callee.expression);
  if (ts.isIdentifier(recv) && ARRAY_STATIC.get(recv.text)?.has(callee.name.text) && !resolveIdentifierBinding(scope.facts.source, recv))
    return true;
  return ARRAY_CHAIN.has(callee.name.text) && isProvenArray(scope, recv, path);
}

function isProvenArrayId(scope: Scope, e: ts.Identifier, path: ReadonlySet<ts.Node>): boolean {
  const b = resolveIdentifierBinding(scope.facts.source, e);
  if (!isUntouchedArray(scope.facts.source, e.text, bindingDeclNode(b))) return false;
  if (b?.kind === 'param') return isArrayTypeNode(scope.facts.source, b.param.type);
  if (b?.kind === 'top-var' || b?.kind === 'local') {
    if (!b.isConst) return false;
    return isArrayTypeNode(scope.facts.source, b.decl?.type) || (!!b.init && isProvenArray(scope, b.init, path));
  }
  const def = anyDefinition(scope, e);
  if (!def?.expr || (def.decl && !isUntouchedArray(def.facts.source, def.name ?? '', def.decl))) return false;
  return isProvenArray({ ...scope, file: def.file, facts: def.facts, args: new Map() }, def.expr, path);
}

/** 证明得了是真数组且 .map/.join 没被篡改：字面量、内置数组构造/静态方法、数组方法链、core 的 many、带数组类型的参数、指向它们的不可变常量 */
function isProvenArray(scope: Scope, expr: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): boolean {
  const e = unwrapValue(expr);
  if (seen.has(e)) return false;
  const path = new Set([...seen, e]);
  if (ts.isArrayLiteralExpression(e)) return true;
  if (ts.isCallExpression(e)) return isProvenArrayCall(scope, e, path);
  return ts.isIdentifier(e) && isProvenArrayId(scope, e, path);
}

/** xs.map(() => 每项).join(隔开)：xs 证明得了是没篡改过的数组，回调不收参数，拼出来只差个数 */
function repeatParts(scope: Scope, e: ts.Expression): { item: ts.Expression; separator?: ts.Expression } | undefined {
  if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression) || e.expression.name.text !== 'join') return undefined;
  const mapped = unwrapValue(e.expression.expression);
  if (!ts.isCallExpression(mapped) || !ts.isPropertyAccessExpression(mapped.expression) || mapped.expression.name.text !== 'map') return undefined;
  if (!isProvenArray(scope, mapped.expression.expression)) return undefined;
  const callback = mapped.arguments.length === 1 ? unwrapValue(mapped.arguments[0]) : undefined;
  const fn = callback && (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) ? callback : undefined;
  const item = fn && !fn.parameters.length ? functionReturnExpr(fn) : undefined;
  return item && e.arguments.length <= 1 ? { item, separator: e.arguments[0] } : undefined;
}

/** 零项、一项、两项三种就够：再多只是同样的接缝重复；两项标 repeated，避免同一条回调里的表名被算两次 */
function expandRepeat(scope: Scope, repeat: { item: ts.Expression; separator?: ts.Expression }): Piece[] | undefined {
  const items = expand(scope, repeat.item);
  const separators = repeat.separator ? expand(scope, repeat.separator) : [literal(',')];
  if (!items || !separators || items.length * (1 + items.length * separators.length) >= MAX_VARIANTS) return undefined;
  const pairs = items.flatMap((a) =>
    separators.flatMap((s) => items.map((b): Piece => ({ ...join(join(a, spliced(s)), spliced(b)), repeated: true }))),
  );
  return [literal(''), ...items, ...pairs];
}

/** 条件是写出来的 true、false，或形参这次收到的是它；别的条件不知道走哪边 */
function knownBoolean(scope: Scope, expr: ts.Expression): boolean | undefined {
  const e = unwrapValue(expr);
  if (e.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (e.kind === ts.SyntaxKind.FalseKeyword) return false;
  const b = ts.isIdentifier(e) ? resolveIdentifierBinding(scope.facts.source, e) : undefined;
  const given = b?.kind === 'param' ? scope.args.get(b.param) : undefined;
  return given && knownBoolean(given.scope, given.expr);
}

function expandChoice(scope: Scope, e: ts.ConditionalExpression): Piece[] | undefined {
  const known = knownBoolean(scope, e.condition);
  if (known !== undefined) return expand(scope, known ? e.whenTrue : e.whenFalse);
  const yes = expand(scope, e.whenTrue);
  const no = expand(scope, e.whenFalse);
  return yes && no && yes.length + no.length <= MAX_VARIANTS ? [...yes, ...no] : undefined;
}

function expandText(scope: Scope, expr: ts.Expression): Piece[] | undefined {
  if (!writtenSql(expr)) return undefined;
  const built = buildSqlString(scope.facts.source, expr);
  const literals = built.text.split('\u0001');
  let all = [literal(literals[0])];
  for (const [i, node] of built.spliceNodes.entries()) {
    const part = expand(scope, node);
    if (!part || all.length * part.length > MAX_VARIANTS) return undefined;
    all = all.flatMap((head) => part.map((p) => join(join(head, spliced(p)), literal(literals[i + 1]))));
  }
  return all;
}

/**
 * 一个名字接着往哪儿找：形参看这次传进来的实参，取属性看只读对象字面量里那个属性（对象和每一层嵌套子对象在定义处和使用处都没被改写或别名化），
 * 别的看它的定义；调用处没给的（外层函数自己的参数）、对象不是只读字面量，找不下去
 */
function enterName(scope: Scope, ref: ts.Expression, objectDepth = 0): Argument | undefined {
  const b = ts.isIdentifier(ref) ? resolveIdentifierBinding(scope.facts.source, ref) : undefined;
  if (b?.kind === 'param') return objectDepth > 0 ? undefined : scope.args.get(b.param);
  const member = memberOf(scope, ref);
  if (member) {
    const target = unwrapValue(member.target);
    const nextDepth = objectDepth + 1;
    if (ts.isIdentifier(target)) {
      const tb = resolveIdentifierBinding(scope.facts.source, target);
      if (!isReadOnlyObject(scope.facts.source, target.text, bindingDeclNode(tb), nextDepth)) return undefined;
    }
    const owner = enterName(scope, target, nextDepth);
    return owner && propertyOf(owner, member.name);
  }
  const def = definitionOf(scope, ref);
  if (!def?.expr || scope.seen.has(def.expr)) return undefined;
  if (objectDepth > 0 && !isReadOnlyObject(def.facts.source, def.name ?? '', def.decl, objectDepth)) return undefined;
  const seen = new Set([...scope.seen, def.expr]);
  return { expr: def.expr, scope: { ...scope, file: def.file, facts: def.facts, args: new Map(), seen } };
}

/** 形参的类型说得清是哪些表名，就是这几个；别的接着展开它指向的 */
function expandName(scope: Scope, ref: ts.Expression): Piece[] | undefined {
  const b = ts.isIdentifier(ref) ? resolveIdentifierBinding(scope.facts.source, ref) : undefined;
  const typed = b?.kind === 'param' ? financeIdTables(b.param) : undefined;
  if (typed) return typed.map(literal);
  const next = enterName(scope, ref);
  return next && expand(next.scope, next.expr);
}

/** 调片段函数：走进函数体，函数体里拼到哪个形参，就接着找这次传给它的实参（没传的用默认值） */
function enterCall(scope: Scope, call: ts.CallExpression): Argument | undefined {
  const callee = unwrapValue(call.expression);
  const def = definitionOf(scope, callee) ?? schemaCheckCall(scope, callee, call.arguments);
  const body = def?.fn && functionReturnExpr(def.fn);
  if (!def?.fn || !body || scope.seen.has(def.fn) || call.arguments.some(ts.isSpreadElement)) return undefined;
  const args = new Map<ts.ParameterDeclaration, Argument>();
  const inner: Scope = { ...scope, file: def.file, facts: def.facts, args, seen: new Set([...scope.seen, def.fn]) };
  def.fn.parameters.forEach((p, i) => {
    if (!ts.isIdentifier(p.name) || p.dotDotDotToken) return;
    if (i < call.arguments.length) args.set(p, { expr: call.arguments[i], scope });
    else if (p.initializer) args.set(p, { expr: p.initializer, scope: inner });
  });
  return { expr: body, scope: inner };
}

function schemaCheckCall(scope: Scope, callee: ts.Expression, args: readonly ts.Expression[]) {
  if (!scope.allowSharedChecks || args.length !== 1) return undefined;
  const column = constantValue(scope, args[0]);
  return typeof column === 'string' && /^[a-z_][a-z0-9_]*$/i.test(column)
    ? sharedSchemaCheck(scope.file, scope.facts, scope.loader, callee)
    : undefined;
}

function expandCall(scope: Scope, call: ts.CallExpression): Piece[] | undefined {
  const inner = enterCall(scope, call);
  return inner && expand(inner.scope, inner.expr);
}

/** 可能以哪个字开头（'' 是空的）：还原得出来的看每一种；还原不出来的，?: 两边分别看，名字、片段函数接着往里找，写出来的文字看写死的开头 */
function heads(scope: Scope, expr: ts.Expression): string[] | undefined {
  const full = expand(scope, expr);
  if (full) return full.map((p) => p.text.slice(0, 1));
  const e = unwrapValue(expr);
  if (ts.isConditionalExpression(e)) {
    const known = knownBoolean(scope, e.condition);
    if (known !== undefined) return heads(scope, known ? e.whenTrue : e.whenFalse);
    const [yes, no] = [heads(scope, e.whenTrue), heads(scope, e.whenFalse)];
    return yes && no ? [...yes, ...no] : undefined;
  }
  const next = ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) ? enterName(scope, e) : ts.isCallExpression(e) ? enterCall(scope, e) : undefined;
  if (next) return heads(next.scope, next.expr);
  const first = writtenSql(e) ? buildSqlString(scope.facts.source, e).text.split('\u0001')[0] : '';
  return first ? [first[0]] : undefined;
}

const topScope = (file: string, facts: Facts, loader: FileLoader, expr: ts.Expression): Scope => ({
  file,
  facts,
  loader,
  module: finalModuleOf(file)?.name,
  args: new Map(),
  seen: new Set(),
  allowSharedChecks: isSchemaDdlSplice(file, expr) ? true : undefined,
});

/** 在 file 里写着的表达式能还原成的几种文字；还原不出来是 undefined */
export const expandAt = (file: string, facts: Facts, loader: FileLoader, expr: ts.Expression): Piece[] | undefined =>
  expand(topScope(file, facts, loader, expr), expr);

/**
 * 这处拼接是对常量的引用、一路顺着本模块的定义、最后落在写出来的 SQL 文字上：那段文字在它定义的地方（同一个主人）整句判过。
 * 中途跨了模块、落在别的东西上的不算。
 */
export function referenceStaysInModule(file: string, facts: Facts, loader: FileLoader, expr: ts.Expression): boolean {
  const isReference = (e: ts.Expression) => ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e);
  if (!isReference(unwrapValue(expr))) return false;
  let at: Argument | undefined = { expr, scope: topScope(file, facts, loader, expr) };
  while (at) {
    const e = unwrapValue(at.expr);
    if (finalModuleOf(at.scope.file)?.name !== at.scope.module) return false;
    if (!isReference(e)) return writtenSql(e);
    at = enterName(at.scope, e);
  }
  return false;
}

/** 在 file 里写着的表达式拼进去以后可能以哪个字开头（'' 是空的）；说不准是 undefined */
export const headsAt = (file: string, facts: Facts, loader: FileLoader, expr: ts.Expression): string[] | undefined =>
  heads(topScope(file, facts, loader, expr), expr);
