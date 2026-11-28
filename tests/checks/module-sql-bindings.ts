// 标识符在本文件里到底绑在哪（形参、局部、import、顶层），以及一个导出名最终在哪个文件定义：
// module-sql.ts 认外来 SQL、检查①认跨模块 SQL 片段和证明财务拼表都靠它。
import ts from 'typescript';
import type { Facts, FileLoader } from './module-sql.js';

export type ResolvedBinding =
  | { kind: 'param'; fnNode: ts.SignatureDeclaration; fnName?: string; param: ts.ParameterDeclaration; isTopFn: boolean }
  | { kind: 'local'; isConst?: boolean; init?: ts.Expression; decl?: ts.VariableDeclaration }
  | { kind: 'import'; imported: string; local: string; spec: string; decl?: ts.Node }
  | { kind: 'namespace-import'; local: string; spec: string; decl?: ts.Node }
  | { kind: 'top-var'; isConst: boolean; exported: boolean; init?: ts.Expression; decl?: ts.VariableDeclaration }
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

const isVarList = (l: ts.VariableDeclarationList) => !(l.flags & (ts.NodeFlags.Let | ts.NodeFlags.Const));
const hoistedVarCache = new WeakMap<ts.Node, Set<string>>();

function collectBindingNames(name: ts.BindingName, out: Set<string>): void {
  if (ts.isIdentifier(name)) out.add(name.text);
  else for (const e of name.elements) if (ts.isBindingElement(e)) collectBindingNames(e.name, out);
}

/** 函数体或顶层语句块里有没有提升到当前作用域的 var target（不跨进嵌套函数和类静态块；按节点缓存避免重复扫树） */
function hasHoistedVar(root: ts.Node, target: string): boolean {
  let names = hoistedVarCache.get(root);
  if (!names) {
    const found = new Set<string>();
    const visit = (n: ts.Node): void => {
      if (n !== root && (ts.isFunctionLike(n) || ts.isClassStaticBlockDeclaration(n))) return;
      if (ts.isVariableDeclarationList(n) && isVarList(n))
        for (const d of n.declarations) collectBindingNames(d.name, found);
      ts.forEachChild(n, visit);
    };
    visit(root);
    hoistedVarCache.set(root, (names = found));
  }
  return names.has(target);
}

function importBinding(s: ts.ImportDeclaration, target: string): ResolvedBinding | undefined {
  if (!ts.isStringLiteral(s.moduleSpecifier) || !s.importClause) return undefined;
  const spec = s.moduleSpecifier.text;
  if (s.importClause.name?.text === target) return { kind: 'import', imported: 'default', local: target, spec, decl: s.importClause };
  const nb = s.importClause.namedBindings;
  if (nb && ts.isNamespaceImport(nb) && nb.name.text === target) return { kind: 'namespace-import', local: target, spec, decl: nb };
  if (nb && ts.isNamedImports(nb)) {
    const hit = nb.elements.find((e) => e.name.text === target);
    if (hit) return { kind: 'import', imported: (hit.propertyName ?? hit.name).text, local: target, spec, decl: hit };
  }
  return undefined;
}

function topBindingInSource(source: ts.SourceFile, target: string): ResolvedBinding | undefined {
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s)) {
      const imp = importBinding(s, target);
      if (imp) return imp;
    } else if (ts.isVariableStatement(s)) {
      const hit = s.declarationList.declarations.find((d) => bindingHasName(d.name, target));
      if (hit)
        return {
          kind: 'top-var',
          isConst: isConstDeclaration(s.declarationList),
          exported: hasModifier(s, ts.SyntaxKind.ExportKeyword),
          init: ts.isIdentifier(hit.name) ? hit.initializer : undefined,
          decl: hit,
        };
    } else if (ts.isFunctionDeclaration(s) && s.name?.text === target) {
      return { kind: 'top-fn', exported: hasModifier(s, ts.SyntaxKind.ExportKeyword), fnNode: s };
    }
  }
  return hasHoistedVar(source, target) ? { kind: 'top-var', isConst: false, exported: false } : undefined;
}

const isConstDeclaration = (n: ts.Node) => !!(ts.getCombinedNodeFlags(n) & ts.NodeFlags.Const);

/** 这几条语句里声明 target 的那个变量：初值、是不是 const */
function declaredHere(statements: ts.NodeArray<ts.Statement>, target: string): ResolvedBinding {
  const found = statements
    .flatMap((s) => (ts.isVariableStatement(s) ? [...s.declarationList.declarations] : []))
    .find((d) => bindingHasName(d.name, target));
  return {
    kind: 'local',
    init: found && ts.isIdentifier(found.name) ? found.initializer : undefined,
    isConst: !!found && isConstDeclaration(found),
    decl: found,
  };
}

/** 解析标识符 id 在 source 里的真实词法绑定（考虑局部块、函数内 var 提升和内层参数遮蔽） */
export function resolveIdentifierBinding(source: ts.SourceFile, id: ts.Identifier): ResolvedBinding | undefined {
  const target = id.text;
  for (let cur: ts.Node | undefined = id.parent; cur && !ts.isSourceFile(cur); cur = cur.parent) {
    if (ts.isFunctionLike(cur)) {
      const param = cur.parameters.find((p) => bindingHasName(p.name, target));
      if (param) {
        const info = functionNameOf(cur);
        return { kind: 'param', fnNode: cur, fnName: info.name, param, isTopFn: info.isTop };
      }
      if ('body' in cur && cur.body && hasHoistedVar(cur.body, target)) return { kind: 'local', isConst: false };
    } else if ((ts.isBlock(cur) || ts.isCaseOrDefaultClause(cur)) && cur.statements.some((s) => statementDeclares(s, target))) {
      return declaredHere(cur.statements, target);
    } else if ((ts.isForStatement(cur) || ts.isForOfStatement(cur) || ts.isForInStatement(cur)) && cur.initializer) {
      if (ts.isVariableDeclarationList(cur.initializer) && cur.initializer.declarations.some((d) => bindingHasName(d.name, target)))
        return { kind: 'local' };
    } else if (ts.isCatchClause(cur) && cur.variableDeclaration && bindingHasName(cur.variableDeclaration.name, target)) {
      return { kind: 'local' };
    }
  }
  return topBindingInSource(source, target);
}

const typeParametersOf = (n: ts.Node): readonly ts.TypeParameterDeclaration[] =>
  ts.isFunctionLike(n) || ts.isClassLike(n) || ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) ? (n.typeParameters ?? []) : [];

const statementsOf = (n: ts.Node): readonly ts.Statement[] => {
  if (ts.isCaseBlock(n)) return n.clauses.flatMap((c) => [...c.statements]);
  return ts.isSourceFile(n) || ts.isBlock(n) || ts.isModuleBlock(n) ? n.statements : [];
};

const declaresType = (s: ts.Statement, name: string) =>
  ((ts.isTypeAliasDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) &&
    s.name?.text === name) ||
  (ts.isImportDeclaration(s) && !!importBinding(s, name));

/** 从使用处往外找类型名绑到哪个声明：内层的类型参数、语句块里的类型声明遮住外层同名的 */
export function typeDeclaration(use: ts.Node, name: string): ts.Node | undefined {
  for (let cur: ts.Node | undefined = use; cur; cur = cur.parent) {
    const declared = typeParametersOf(cur).find((p) => p.name.text === name) ?? statementsOf(cur).find((s) => declaresType(s, name));
    if (declared) return declared;
  }
  return undefined;
}

/** 赋值号左边、for … of / in 直接接的目标；别的节点没有 */
function assignmentTarget(n: ts.Node): ts.Node | undefined {
  if (ts.isForOfStatement(n) || ts.isForInStatement(n)) return ts.isVariableDeclarationList(n.initializer) ? undefined : n.initializer;
  if (!ts.isBinaryExpression(n)) return undefined;
  const { kind } = n.operatorToken;
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment ? n.left : undefined;
}

/** 这个形参在函数里有没有被重新赋值或直接改写属性（含解构赋值、复合赋值、以及函数内带初值或循环头的同名 var 声明） */
export function isReassigned(source: ts.SourceFile, fn: ts.SignatureDeclaration, param: ts.ParameterDeclaration): boolean {
  const paramName = ts.isIdentifier(param.name) ? param.name.text : undefined;
  const writesParam = (n: ts.Node): boolean => {
    const e = ts.isExpression(n) ? unwrapValue(n) : n;
    if (ts.isIdentifier(e)) {
      const b = resolveIdentifierBinding(source, e);
      return b?.kind === 'param' && b.param === param;
    }
    if (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e)) return writesParam(e.expression);
    if (ts.isArrayLiteralExpression(e)) return e.elements.some(writesParam);
    if (ts.isObjectLiteralExpression(e)) return e.properties.some(writesParam);
    if (ts.isShorthandPropertyAssignment(e)) return writesParam(e.name);
    if (ts.isPropertyAssignment(e)) return writesParam(e.initializer);
    if (ts.isSpreadElement(e) || ts.isSpreadAssignment(e)) return writesParam(e.expression);
    return ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.EqualsToken && writesParam(e.left);
  };
  const varOverwritesParam = (n: ts.Node): boolean => {
    if (!paramName || !ts.isVariableDeclarationList(n) || !isVarList(n)) return false;
    const inLoop = ts.isForOfStatement(n.parent) || ts.isForInStatement(n.parent);
    return n.declarations.some((d) => bindingHasName(d.name, paramName) && (inLoop || !!d.initializer));
  };
  const assigns = (n: ts.Node, inNested = false): boolean => {
    const nested = inNested || (n !== fn && (ts.isFunctionLike(n) || ts.isClassStaticBlockDeclaration(n)));
    const target = assignmentTarget(n);
    return (!!target && writesParam(target)) || (!nested && varOverwritesParam(n)) || !!ts.forEachChild(n, (c) => assigns(c, nested));
  };
  return assigns(fn);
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

type Exported = { expr?: ts.Expression; fn?: ts.FunctionDeclaration; decl?: ts.VariableDeclaration; reexportSpec?: string; reexportName?: string };

/** 顶层名字在本文件里指向的值：const 沿初值往下找、顶层函数取返回式；import 进来的名字转到对方文件接着找 */
function topValue(source: ts.SourceFile, name: string, seen = new Set<string>()): Exported {
  const b = topBindingInSource(source, name);
  if (b?.kind === 'import') return { reexportSpec: b.spec, reexportName: b.imported };
  if (b?.kind === 'top-var' && b.isConst && b.init) {
    const res = valueOf(source, b.init, seen.add(name));
    return res.expr && !res.decl ? { ...res, decl: b.decl } : res;
  }
  return b?.kind === 'top-fn' ? { expr: functionReturnExpr(b.fnNode), fn: b.fnNode } : {};
}

/** 一个值解开包层以后：又是个名字就接着找，否则就是它 */
function valueOf(source: ts.SourceFile, expr: ts.Expression, seen = new Set<string>()): Exported {
  const value = unwrapValue(expr);
  if (!ts.isIdentifier(value)) return { expr: value };
  return seen.has(value.text) ? {} : topValue(source, value.text, seen);
}

/** 写在语句上的默认导出：export default 值（或本地名字）、export default function */
function defaultExport(source: ts.SourceFile): Exported {
  for (const s of source.statements) {
    if (ts.isExportAssignment(s) && !s.isExportEquals) return valueOf(source, s.expression);
    if (ts.isFunctionDeclaration(s) && hasModifier(s, ts.SyntaxKind.DefaultKeyword)) return { expr: functionReturnExpr(s), fn: s };
  }
  return {};
}

/** 取出本文件导出名 exportedName 对应的值：直接导出、export { x as y }（含先导入再导出、转出）、默认导出 */
export function findExportedValueExpr(source: ts.SourceFile, exportedName: string): Exported {
  const named = findNamedExportHit(source, exportedName);
  if (named) return named.spec ? { reexportSpec: named.spec, reexportName: named.targetName } : topValue(source, named.targetName);
  if (exportedName === 'default') return defaultExport(source);
  const b = topBindingInSource(source, exportedName);
  return (b?.kind === 'top-var' || b?.kind === 'top-fn') && b.exported ? topValue(source, exportedName) : {};
}

export function functionReturnExpr(fn: ts.FunctionLikeDeclaration): ts.Expression | undefined {
  if (!fn.body) return undefined;
  if (!ts.isBlock(fn.body)) return fn.body;
  if (fn.body.statements.length === 1 && ts.isReturnStatement(fn.body.statements[0])) return fn.body.statements[0].expression;
  return undefined;
}

/** 解开不改运行时值的包层：括号、as（含 as const）、<类型>、satisfies、非空断言 */
export const unwrapValue = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) ||
  ts.isAsExpression(e) ||
  ts.isTypeAssertionExpression(e) ||
  ts.isSatisfiesExpression(e) ||
  ts.isNonNullExpression(e)
    ? unwrapValue(e.expression)
    : e;

/** 名字指向的不可变常量（顶层的、函数里的）的初值 */
function constInit(source: ts.SourceFile, e: ts.Expression): ts.Expression | undefined {
  const b = ts.isIdentifier(e) ? resolveIdentifierBinding(source, e) : undefined;
  return (b?.kind === 'top-var' || b?.kind === 'local') && b.isConst && b.init ? unwrapValue(b.init) : undefined;
}

/** 调的是本文件哪个函数（顶层函数、常量里的箭头函数和函数表达式）：它的返回式 */
function calledReturn(source: ts.SourceFile, call: ts.CallExpression): ts.Expression | undefined {
  const callee = unwrapValue(call.expression);
  const b = ts.isIdentifier(callee) ? resolveIdentifierBinding(source, callee) : undefined;
  const held = constInit(source, callee);
  const fn = b?.kind === 'top-fn' ? b.fnNode : held && (ts.isArrowFunction(held) || ts.isFunctionExpression(held)) ? held : undefined;
  return fn && functionReturnExpr(fn);
}

const isGlobalRegExp = (source: ts.SourceFile, e: ts.Expression) =>
  ts.isIdentifier(e) && e.text === 'RegExp' && !resolveIdentifierBinding(source, e);

/** 这个绑定对应的声明节点（用来在同一文件里找指同一个绑定的全部引用） */
export function bindingDeclNode(b: ResolvedBinding | undefined): ts.Node | undefined {
  if (!b) return undefined;
  if (b.kind === 'param') return b.param;
  if (b.kind === 'top-fn') return b.fnNode;
  return b.decl;
}

const isWrapperNode = (n: ts.Node) =>
  ts.isParenthesizedExpression(n) ||
  ts.isAsExpression(n) ||
  ts.isTypeAssertionExpression(n) ||
  ts.isSatisfiesExpression(n) ||
  ts.isNonNullExpression(n);

const outermostExpr = (n: ts.Node): ts.Node => (isWrapperNode(n.parent) ? outermostExpr(n.parent) : n);

/** 标识符本身是声明名、属性名、导出名、类型写法，不是运行时值引用 */
function isNonValuePosition(id: ts.Identifier): boolean {
  const p = id.parent;
  if ((ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) || ts.isBindingElement(p)) && p.name === id) return true;
  if ((ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) && (p.name === id || (ts.isImportSpecifier(p) && p.propertyName === id)))
    return true;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyAccessExpression(p)) && p.name === id) return true;
  if (ts.isExportSpecifier(p)) return true;
  let cur: ts.Node = id;
  while (ts.isQualifiedName(cur.parent)) cur = cur.parent;
  return ts.isTypeQueryNode(cur.parent) || ts.isTypeReferenceNode(cur.parent);
}

/** source 里是否有 eval 调用/引用 */
function fileHasEval(source: ts.SourceFile): boolean {
  const visit = (n: ts.Node): boolean => (ts.isIdentifier(n) && n.text === 'eval') || !!ts.forEachChild(n, visit);
  return visit(source);
}

/** 找出 source 里所有指向同一个绑定的运行时值引用 */
function valueRefsOf(source: ts.SourceFile, name: string, decl: ts.Node): ts.Identifier[] {
  const refs: ts.Identifier[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && n.text === name && !isNonValuePosition(n) && bindingDeclNode(resolveIdentifierBinding(source, n)) === decl)
      refs.push(n);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return refs;
}

/** 往外穿过多层解构赋值的左侧容器（如 ({ tail: parts.tail } = x)、[parts.tail = 'a'] = x） */
function isInAssignmentTarget(n: ts.Node): boolean {
  let cur: ts.Node = n;
  while (cur.parent) {
    const p = cur.parent;
    if (assignmentTarget(p) === cur) return true;
    const destructuring =
      (ts.isPropertyAssignment(p) && p.initializer === cur) ||
      ts.isShorthandPropertyAssignment(p) ||
      ts.isObjectLiteralExpression(p) ||
      ts.isArrayLiteralExpression(p) ||
      ts.isSpreadElement(p) ||
      ts.isSpreadAssignment(p) ||
      ts.isParenthesizedExpression(p) ||
      (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && p.left === cur);
    if (!destructuring) return false;
    cur = p;
  }
  return false;
}

/** 表达式 n 是不是被写（赋值左边含解构赋值、delete、++、--、for-of/in 目标） */
function isMutatedTarget(n: ts.Node): boolean {
  const p = n.parent;
  if (isInAssignmentTarget(n) || ts.isDeleteExpression(p)) return true;
  return (ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
    (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken);
}

const REGEX_READ_METHODS = new Set(['exec', 'test']);
const REGEX_READ_PROPS = new Set(['source', 'flags', 'global', 'ignoreCase', 'multiline', 'sticky', 'unicode', 'dotAll', 'lastIndex']);

/** 证明这个变量指的正则在本文件没被传出去、没被改属性（只调 exec/test 或读内置只读属性） */
function isUntouchedRegex(source: ts.SourceFile, id: ts.Identifier): boolean {
  const decl = bindingDeclNode(resolveIdentifierBinding(source, id));
  if (!decl || fileHasEval(source)) return false;
  return valueRefsOf(source, id.text, decl).every((ref) => {
    const n = outermostExpr(ref);
    const p = n.parent;
    if (!ts.isPropertyAccessExpression(p) || p.expression !== n || isMutatedTarget(p)) return false;
    if (REGEX_READ_METHODS.has(p.name.text) && ts.isCallExpression(p.parent) && p.parent.expression === p) return true;
    return REGEX_READ_PROPS.has(p.name.text) && !(ts.isCallExpression(p.parent) && p.parent.expression === p);
  });
}

/** 证明得了是正则：正则字面量、全局的 RegExp(…)、new RegExp(…)，或沿没被碰过的不可变常量、本文件函数的返回式追到它们 */
export function isRegexValue(source: ts.SourceFile, expr: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): boolean {
  const e = unwrapValue(expr);
  if (seen.has(e)) return false;
  if (e.kind === ts.SyntaxKind.RegularExpressionLiteral) return true;
  if ((ts.isNewExpression(e) || ts.isCallExpression(e)) && isGlobalRegExp(source, unwrapValue(e.expression))) return true;
  if (ts.isIdentifier(e)) {
    if (!isUntouchedRegex(source, e)) return false;
    const init = constInit(source, e);
    return !!init && isRegexValue(source, init, new Set([...seen, e]));
  }
  const next = ts.isCallExpression(e) ? calledReturn(source, e) : undefined;
  return !!next && isRegexValue(source, next, new Set([...seen, e]));
}

/** 对象属性读取链是不是纯读（不写、不 delete、不调它的方法）；needDeeper 时这一层必须继续取子属性（防嵌套子对象逃逸到别名或函数） */
function isSafeMemberRead(node: ts.Node, needDeeper: number): boolean {
  const n = outermostExpr(node);
  const p = n.parent;
  if (isMutatedTarget(n)) return false;
  if (ts.isCallExpression(p) && p.expression === n) return false;
  if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n)
    return isSafeMemberRead(p, Math.max(0, needDeeper - 1));
  return needDeeper === 0;
}

/** 对象变量在 source 里全程只读：没有 eval，只做只读属性读取、对象展开（...obj）、导出本身或调用方显式允许的只读引用；depth > 1 时每一层嵌套子对象都不得逃逸 */
export function isReadOnlyObject(
  source: ts.SourceFile,
  name: string,
  decl: ts.Node | undefined,
  depth = 1,
  allowRef?: (ref: ts.Identifier) => boolean,
): boolean {
  if (!decl || fileHasEval(source)) return false;
  return valueRefsOf(source, name, decl).every((ref) => {
    if (allowRef?.(ref)) return true;
    const n = outermostExpr(ref);
    const p = n.parent;
    if (ts.isSpreadAssignment(p) || (ts.isExportAssignment(p) && !p.isExportEquals)) return true;
    if ((ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) && p.expression === n)
      return isSafeMemberRead(p, Math.max(0, depth - 1));
    return false;
  });
}

const ARRAY_SAFE_METHODS = new Set([
  'map', 'filter', 'slice', 'sort', 'toSorted', 'join', 'includes', 'some', 'every', 'forEach', 'find', 'findIndex',
  'indexOf', 'flatMap', 'concat', 'reduce', 'at',
]);

/** 数组变量在 source 里没被改写方法、没被传给外部函数篡改（只读 length、下标、安全数组方法、展开或返回） */
export function isUntouchedArray(source: ts.SourceFile, name: string, decl: ts.Node | undefined): boolean {
  if (!decl || fileHasEval(source)) return false;
  return valueRefsOf(source, name, decl).every((ref) => {
    const n = outermostExpr(ref);
    const p = n.parent;
    if (ts.isSpreadElement(p) || ts.isReturnStatement(p)) return true;
    if (ts.isElementAccessExpression(p) && p.expression === n) return !isMutatedTarget(p);
    if (ts.isPropertyAccessExpression(p) && p.expression === n && !isMutatedTarget(p)) {
      if (p.name.text === 'length') return true;
      return ARRAY_SAFE_METHODS.has(p.name.text) && ts.isCallExpression(p.parent) && p.parent.expression === p;
    }
    return false;
  });
}

/** 静态字符串常量表达式（字面量、无插值模板、+ 相接、不可变常量）：用于认 db['pre' + 'pare'] 这类计算属性名 */
export function constantString(source: ts.SourceFile, expr: ts.Expression, seen: ReadonlySet<ts.Node> = new Set()): string | undefined {
  const e = unwrapValue(expr);
  if (seen.has(e)) return undefined;
  if (ts.isStringLiteralLike(e)) return e.text;
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const [a, b] = [constantString(source, e.left, seen), constantString(source, e.right, seen)];
    return a !== undefined && b !== undefined ? a + b : undefined;
  }
  if (ts.isIdentifier(e)) {
    const init = constInit(source, e);
    return init ? constantString(source, init, new Set([...seen, e])) : undefined;
  }
  return undefined;
}

/** 插值表达式若指向静态 import 进来的名字（含 ns.prop、fn() 调用、先接到本地常量上），返回标签、模块说明符与对方导出名 */
export function spliceImportTarget(
  source: ts.SourceFile,
  expr: ts.Expression,
  seen = new Set<ts.Node>(),
): { label: string; spec: string; exported: string } | undefined {
  const e = unwrapValue(expr);
  const target = ts.isCallExpression(e) ? unwrapValue(e.expression) : e;
  if (ts.isIdentifier(target)) {
    const b = resolveIdentifierBinding(source, target);
    if (b?.kind === 'import') return { label: target.text, spec: b.spec, exported: b.imported };
    const held = (b?.kind === 'top-var' || b?.kind === 'local') && b.isConst ? b.init : undefined;
    return held && !seen.has(held) ? spliceImportTarget(source, held, seen.add(held)) : undefined;
  }
  if (ts.isPropertyAccessExpression(target) && ts.isIdentifier(target.expression)) {
    const b = resolveIdentifierBinding(source, target.expression);
    if (b?.kind === 'namespace-import')
      return { label: `${target.expression.text}.${target.name.text}`, spec: b.spec, exported: target.name.text };
  }
  return undefined;
}

/** 顺着 export { x } from / export * from 追到最终定义导出名 exportedName 的文件和值表达式 */
export function traceExportOrigin(
  file: string,
  exportedName: string,
  loader: FileLoader,
  seen = new Set<string>(),
): { file: string; facts: Facts; expr: ts.Expression; fn?: ts.FunctionDeclaration; decl?: ts.VariableDeclaration } | undefined {
  if (seen.has(file + ':' + exportedName)) return undefined;
  seen.add(file + ':' + exportedName);
  const facts = loader.getFacts(file);
  if (!facts) return undefined;
  const direct = findExportedValueExpr(facts.source, exportedName);
  if (direct.expr) return { file, facts, expr: direct.expr, fn: direct.fn, decl: direct.decl };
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
