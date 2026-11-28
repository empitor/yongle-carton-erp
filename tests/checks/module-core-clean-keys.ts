// 基础不放业务（module-core-clean-fields.ts）的键名求值与结构写入辅助：
// - 按 TypeScript 词法绑定（declOf）收集局部与顶层变量候选值、带时序的别名写入与 Object.assign / 属性赋值 / defineProperty；
// - 映射类型键重命名（模板字面量类型、泛型别名、括号/元组/never 条件类型精确求值与兜底提取）。
import ts from 'typescript';
import { prover, unwrapValue } from './module-core-clean-proof.js';

export type FieldRef = { decl: string; field: string; top?: string };
export type Proof = ReturnType<typeof prover>;
export type KeyEnv = ReadonlyMap<string, ReadonlySet<string>>;

/** 节点所在源码位置与直接宿主作用域（undefined 表示顶层），供统一时序判定复用 */
export type TimedSite = { node: ts.Node; pos: number; scope: ts.Node | undefined };

/** 从对象属性上的事后写入收集到的补充结构：带位置和宿主作用域，用于过滤确定发生在取值之后的写入 */
export type ShapeExtra = TimedSite & (
  | { kind: 'spread'; expr: ts.Expression }
  | { kind: 'descriptors'; expr: ts.Expression }
  | { kind: 'defineProp'; keyExpr: ts.Expression; descExpr: ts.Expression }
  | { kind: 'prop'; keyExpr?: ts.Expression; name?: string; value?: ts.Expression }
);
type TimedExpr = TimedSite & { expr: ts.Expression };
type AliasEdge = TimedSite & { from: ts.Declaration; to: ts.Declaration };

export type KeyStore = {
  p: Proof;
  varValues: Map<ts.Declaration, TimedExpr[]>;
  directExtras: Map<ts.Declaration, ShapeExtra[]>;
  aliasEdges: AliasEdge[];
};

export const propNameText = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) ? name.text : undefined;

const enclosingScope = (n: ts.Node): ts.Node | undefined =>
  ts.findAncestor(n.parent, (c) => (ts.isSourceFile(c) ? 'quit' : ts.isFunctionLike(c) || ts.isClassLike(c)));

/** 同一 switch 里 default 在当前子句处或之前（含向后贯穿），且写入落在排在后面的 case 条件表达式里 */
function switchCaseExprPrecedes(useSite: ts.Node, writeNode: ts.Node, clause: ts.CaseOrDefaultClause): boolean {
  const sw = clause.parent.parent;
  if (!ts.isSwitchStatement(sw)) return false;
  if (ts.isCaseClause(clause) && useSite.pos >= clause.expression.pos && useSite.end <= clause.expression.end) return false;
  const clauses = sw.caseBlock.clauses;
  const idx = clauses.indexOf(clause);
  if (idx < 0 || !clauses.slice(0, idx + 1).some(ts.isDefaultClause)) return false;
  return clauses.slice(idx + 1).some((c) => ts.isCaseClause(c) && writeNode.pos >= c.expression.pos && writeNode.end <= c.expression.end);
}

const inLoopOnceHeader = (useSite: ts.Node, loop: ts.IterationStatement): boolean => {
  const once = ts.isForStatement(loop) ? loop.initializer : ts.isForOfStatement(loop) || ts.isForInStatement(loop) ? loop.expression : undefined;
  return !!once && useSite.pos >= once.pos && useSite.end <= once.end;
};

/** 同一作用域内可能倒序执行的控制流：循环回绕（写入在同一个循环内且读取不在一次性头部），或 switch 中 default（含向后贯穿到 case 体）晚于排在后面的 case 表达式 */
function inUnorderedControl(useSite: ts.Node, writeNode: ts.Node, ownerScope: ts.Node | undefined): boolean {
  for (let cur: ts.Node | undefined = useSite.parent; cur && cur !== ownerScope && !ts.isSourceFile(cur); cur = cur.parent) {
    if (ts.isIterationStatement(cur, false) && writeNode.pos < cur.end && !inLoopOnceHeader(useSite, cur)) return true;
    if (ts.isCaseOrDefaultClause(cur) && switchCaseExprPrecedes(useSite, writeNode, cur)) return true;
  }
  return false;
}

const RETURNS_FIRST_ARG = new Set(['assign', 'defineProperties', 'defineProperty', 'freeze', 'seal', 'preventExtensions']);

/** 调用的是全局 Object.<method> 且返回第 0 个参数对象本身时，返回该方法名 */
export function isObjectReturnCall(e: ts.CallExpression, p: Proof): string | undefined {
  if (e.arguments.length < 1 || !ts.isPropertyAccessExpression(e.expression)) return undefined;
  const { expression: obj, name } = e.expression;
  return ts.isIdentifier(obj) && obj.text === 'Object' && p.isGlobal(obj) && RETURNS_FIRST_ARG.has(name.text) ? name.text : undefined;
}

/** 解出表达式直接指向的同一对象声明：标识符本身，或返回第 0 个参数引用的全局 Object.* 调用 */
function aliasTargetDecl(expr: ts.Expression, p: Proof): ts.Declaration | undefined {
  const e = unwrapValue(expr);
  if (ts.isIdentifier(e)) return p.declOf(e);
  return ts.isCallExpression(e) && isObjectReturnCall(e, p) ? aliasTargetDecl(e.arguments[0], p) : undefined;
}

/** 能证明写入 w 严格晚于 useSite 执行（同在直接宿主作用域、源码在后且不受循环或 switch-case 表达式倒序影响） */
const happensStrictlyAfter = (w: TimedSite, useSite: ts.Node | undefined, ownerScope: ts.Node | undefined) =>
  !!useSite &&
  w.scope === ownerScope &&
  enclosingScope(useSite) === ownerScope &&
  w.pos >= useSite.getEnd() &&
  !inUnorderedControl(useSite, w.node, ownerScope);

function recordObjectCall(store: KeyStore, n: ts.CallExpression, place: TimedSite) {
  const method = isObjectReturnCall(n, store.p);
  if (!method) return;
  const decl = aliasTargetDecl(n.arguments[0], store.p);
  if (!decl) return;
  const push = (item: ShapeExtra) => store.directExtras.set(decl, [...(store.directExtras.get(decl) ?? []), item]);
  if (method === 'assign') n.arguments.slice(1).forEach((src) => push({ ...place, kind: 'spread', expr: src }));
  else if (method === 'defineProperties') push({ ...place, kind: 'descriptors', expr: n.arguments[1] });
  else if (method === 'defineProperty' && n.arguments.length >= 3)
    push({ ...place, kind: 'defineProp', keyExpr: n.arguments[1], descExpr: n.arguments[2] });
}

function recordAssignment(store: KeyStore, n: ts.BinaryExpression, place: TimedSite) {
  const lhs = unwrapValue(n.left);
  const rhs = unwrapValue(n.right);
  if (ts.isIdentifier(lhs)) {
    const decl = store.p.declOf(lhs);
    if (!decl) return;
    store.varValues.set(decl, [...(store.varValues.get(decl) ?? []), { ...place, expr: n.right }]);
    const rhsDecl = aliasTargetDecl(rhs, store.p);
    if (rhsDecl && rhsDecl !== decl) store.aliasEdges.push({ from: decl, to: rhsDecl, ...place });
    return;
  }
  if (!ts.isPropertyAccessExpression(lhs) && !ts.isElementAccessExpression(lhs)) return;
  const decl = aliasTargetDecl(lhs.expression, store.p);
  if (!decl) return;
  const item: ShapeExtra = ts.isPropertyAccessExpression(lhs)
    ? { ...place, kind: 'prop', name: lhs.name.text, value: n.right }
    : { ...place, kind: 'prop', keyExpr: lhs.argumentExpression, value: n.right };
  store.directExtras.set(decl, [...(store.directExtras.get(decl) ?? []), item]);
}

/** 按词法声明收集全文件（含局部函数体）的变量取值、对象写入与带时序的别名关系 */
export function buildKeyStore(source: ts.SourceFile, p: Proof): KeyStore {
  const store: KeyStore = { p, varValues: new Map(), directExtras: new Map(), aliasEdges: [] };
  const visit = (n: ts.Node): void => {
    const place = (): TimedSite => ({ node: n, pos: n.getStart(source), scope: enclosingScope(n) });
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
      const pl = place();
      store.varValues.set(n, [...(store.varValues.get(n) ?? []), { ...pl, expr: n.initializer }]);
      const rhs = unwrapValue(n.initializer);
      const rhsDecl = aliasTargetDecl(rhs, p);
      if (rhsDecl && rhsDecl !== n) store.aliasEdges.push({ from: n, to: rhsDecl, ...pl });
    } else if (ts.isCallExpression(n) && n.arguments.length >= 2) recordObjectCall(store, n, place());
    else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) recordAssignment(store, n, place());
    ts.forEachChild(n, visit);
  };
  visit(source);
  return store;
}

function unconditionalStmtOf(n: ts.Node): ts.Statement | undefined {
  if (ts.isVariableDeclaration(n)) return ts.isVariableStatement(n.parent.parent) ? n.parent.parent : undefined;
  let cur: ts.Node = n;
  while (ts.isParenthesizedExpression(cur.parent)) cur = cur.parent;
  return ts.isExpressionStatement(cur.parent) ? cur.parent : undefined;
}

const statementListOf = (n: ts.Node): readonly ts.Statement[] | undefined =>
  ts.isSourceFile(n) || ts.isBlock(n) || ts.isCaseOrDefaultClause(n) ? n.statements : undefined;

/** 写入 writeNode 所在的必然求值语句支配 useSite（二者同在 ownerScope 且语句顺序严格在前） */
function dominatesUse(writeNode: ts.Node, useSite: ts.Node | undefined, ownerScope: ts.Node | undefined): boolean {
  if (!useSite || enclosingScope(writeNode) !== ownerScope || enclosingScope(useSite) !== ownerScope) return false;
  const stmt = unconditionalStmtOf(writeNode);
  const list = stmt ? statementListOf(stmt.parent) : undefined;
  if (!stmt || !list) return false;
  let useChild: ts.Node | undefined = useSite;
  while (useChild && useChild.parent !== stmt.parent) useChild = useChild.parent;
  if (!useChild) return false;
  const wIdx = list.indexOf(stmt);
  return wIdx >= 0 && list.findIndex((s) => s === useChild) > wIdx;
}

/** 变量 decl 在 afterNode 之后、beforeSite 之前是否已被必然执行的重赋值覆盖 */
function isOverwrittenBetween(store: KeyStore, decl: ts.Declaration, afterNode: ts.Node, beforeSite: ts.Node | undefined): boolean {
  if (!beforeSite) return false;
  const ownerScope = enclosingScope(decl);
  return (store.varValues.get(decl) ?? []).some(
    (w) => w.node !== afterNode && happensStrictlyAfter(w, afterNode, ownerScope) && dominatesUse(w.node, beforeSite, ownerScope),
  );
}

const nextAfterEdge = (cur: AliasEdge | undefined, edge: AliasEdge): AliasEdge | undefined => {
  if (!cur) return edge;
  return happensStrictlyAfter(edge, cur.node, enclosingScope(edge.from)) ? edge : undefined;
};

type ExtraVisit = { decl: ts.Declaration; afterEdge?: AliasEdge; boundNode?: ts.Node };

function isExtraSkipped(store: KeyStore, cur: ExtraVisit, ex: ShapeExtra, useSite: ts.Node | undefined): boolean {
  const ownerScope = enclosingScope(cur.decl);
  if (happensStrictlyAfter(ex, useSite, ownerScope)) return true;
  if (cur.afterEdge && happensStrictlyAfter(cur.afterEdge, ex.node, ownerScope)) return true;
  if (cur.afterEdge && isOverwrittenBetween(store, cur.decl, cur.afterEdge.node, ex.node)) return true;
  return !!cur.boundNode && isOverwrittenBetween(store, cur.decl, cur.boundNode, ex.node);
}

function enqueueAliasEdges(store: KeyStore, cur: ExtraVisit, useSite: ts.Node | undefined, queue: ExtraVisit[]) {
  for (const edge of store.aliasEdges) {
    if (happensStrictlyAfter(edge, useSite, enclosingScope(edge.from))) continue;
    if (edge.to === cur.decl) {
      if (!cur.boundNode || !isOverwrittenBetween(store, cur.decl, cur.boundNode, edge.node))
        queue.push({ decl: edge.from, afterEdge: nextAfterEdge(cur.afterEdge, edge) });
    } else if (!cur.afterEdge && edge.from === cur.decl && !isOverwrittenBetween(store, cur.decl, edge.node, useSite)) {
      queue.push({ decl: edge.to, boundNode: edge.node });
    }
  }
}

/** 找出在 useSite 之前可能作用到声明 decl 所指对象上的全部写入（沿别名传播，排除早于建立别名、重绑覆盖后与晚于取值点的写入） */
export function extrasForDecl(
  store: KeyStore,
  decl: ts.Declaration,
  useSite: ts.Node | undefined,
  boundAt?: ts.Node,
): ShapeExtra[] {
  const out: ShapeExtra[] = [];
  const seenExtras = new Set<ShapeExtra>();
  const visited = new Map<ts.Declaration, Set<string>>();
  const queue: ExtraVisit[] = [{ decl, boundNode: boundAt }];
  while (queue.length) {
    const cur = queue.pop();
    if (!cur) continue;
    const stateKey = `${cur.afterEdge?.pos ?? -1}:${cur.boundNode?.pos ?? -1}`;
    const states = visited.get(cur.decl) ?? new Set<string>();
    if (states.has(stateKey)) continue;
    states.add(stateKey);
    visited.set(cur.decl, states);
    for (const ex of store.directExtras.get(cur.decl) ?? []) {
      if (seenExtras.has(ex) || isExtraSkipped(store, cur, ex, useSite)) continue;
      seenExtras.add(ex);
      out.push(ex);
    }
    enqueueAliasEdges(store, cur, useSite, queue);
  }
  return out;
}

/** 在 useSite 之前可能赋给变量 decl 的全部右值（排除晚于 useSite 的写入，以及已被后续必然执行赋值覆盖的同作用域旧写入） */
export function varExprsBefore(store: KeyStore, decl: ts.Declaration, useSite: ts.Node | undefined): TimedExpr[] {
  const ownerScope = enclosingScope(decl);
  const alive = (store.varValues.get(decl) ?? []).filter((v) => !happensStrictlyAfter(v, useSite, ownerScope));
  if (!useSite || alive.length <= 1) return alive;
  const killers = alive.filter((v) => dominatesUse(v.node, useSite, ownerScope));
  if (!killers.length) return alive;
  return alive.filter((v) => !killers.some((k) => k !== v && happensStrictlyAfter(k, v.node, ownerScope)));
}

export type EnumerableState = 'true' | 'false' | 'omitted' | 'unknown';

function literalEnumerable(obj: ts.ObjectLiteralExpression): EnumerableState {
  let state: EnumerableState = 'omitted';
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) return 'unknown';
    const name = propNameText(prop.name);
    if (name === undefined) return 'unknown';
    if (name !== 'enumerable') continue;
    if (!ts.isPropertyAssignment(prop)) return 'unknown';
    const v = unwrapValue(prop.initializer);
    state = v.kind === ts.SyntaxKind.TrueKeyword ? 'true' : v.kind === ts.SyntaxKind.FalseKeyword ? 'false' : 'unknown';
  }
  return state;
}

/** 判断属性描述符的 enumerable 状态（支持字面量及未改写的本地描述符变量；证明不了时返回 unknown） */
export function descriptorEnumerable(
  descExpr: ts.Expression,
  store: KeyStore,
  at: ts.Node | undefined,
  seen: ReadonlySet<ts.Declaration> = new Set(),
): EnumerableState {
  const e = unwrapValue(descExpr);
  if (ts.isObjectLiteralExpression(e)) return literalEnumerable(e);
  if (!ts.isIdentifier(e)) return 'unknown';
  const decl = store.p.declOf(e);
  if (!decl || seen.has(decl) || extrasForDecl(store, decl, at).length > 0) return 'unknown';
  const vals = varExprsBefore(store, decl, at);
  if (!vals.length) return 'unknown';
  const next = new Set([...seen, decl]);
  const states = vals.map((v) => descriptorEnumerable(v.expr, store, v.expr, next));
  if (states.every((st) => st === 'false')) return 'false';
  if (states.every((st) => st === 'false' || st === 'omitted')) return 'omitted';
  return states.some((st) => st === 'true') ? 'true' : 'unknown';
}

/** 提取属性描述符对象里的 value / get 值表达式（非字面量时保守返回描述符自身） */
export function descriptorValueExprs(descExpr: ts.Expression): ts.Expression[] {
  const e = unwrapValue(descExpr);
  if (!ts.isObjectLiteralExpression(e)) return [descExpr];
  const out: ts.Expression[] = [];
  for (const p of e.properties) {
    if (ts.isSpreadAssignment(p)) {
      out.push(p.expression);
      continue;
    }
    const name = propNameText(p.name);
    if (name === 'value' && ts.isPropertyAssignment(p)) out.push(p.initializer);
    else if (name === 'value' && ts.isShorthandPropertyAssignment(p)) out.push(p.name);
    else if (name === 'get' && ts.isPropertyAssignment(p)) out.push(p.initializer);
  }
  return out;
}

const KEY_CAP = 32;
const combineStrings = (a: string[], b: string[]): string[] =>
  a.length * b.length > KEY_CAP ? [] : a.flatMap((x) => b.map((y) => x + y));

/** 静态可算出的字符串候选值（字面量、模板插值、+ 相接、按词法绑定的变量初值与取值前重赋值） */
export function staticStrings(
  raw: ts.Expression,
  store: KeyStore,
  useSite?: ts.Node,
  seen: ReadonlySet<ts.Declaration> = new Set(),
): string[] {
  const e = unwrapValue(raw);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return [e.text];
  if (ts.isTemplateExpression(e)) {
    let acc = [e.head.text];
    for (const span of e.templateSpans) {
      const part = staticStrings(span.expression, store, useSite ?? e, seen);
      if (!part.length) return [];
      acc = combineStrings(acc, part).map((x) => x + span.literal.text);
    }
    return acc;
  }
  if (ts.isBinaryExpression(e) && e.operatorToken.kind === ts.SyntaxKind.PlusToken)
    return combineStrings(staticStrings(e.left, store, useSite ?? e, seen), staticStrings(e.right, store, useSite ?? e, seen));
  if (ts.isIdentifier(e)) {
    const decl = store.p.declOf(e);
    if (!decl || seen.has(decl)) return [];
    const vals = varExprsBefore(store, decl, useSite ?? e);
    const next = new Set([...seen, decl]);
    return [...new Set(vals.flatMap((v) => staticStrings(v.expr, store, v.expr, next)))].slice(0, KEY_CAP);
  }
  return [];
}

/** 属性名（含静态计算属性名 [key]、[`${domain}Id`]）：computed 为真时不标顶层键，防止收窄把它误删 */
export function resolvedPropNames(name: ts.PropertyName, store: KeyStore, useSite?: ts.Node): { keys: string[]; computed: boolean } {
  const plain = propNameText(name);
  if (plain !== undefined) return { keys: [plain], computed: false };
  return ts.isComputedPropertyName(name)
    ? { keys: staticStrings(name.expression, store, useSite ?? name), computed: true }
    : { keys: [], computed: true };
}

/** 复杂键名类型里出现的字面量文字段（条件类型只看真假分支、不把 extends 比较字面量当字段），兜底提取且不标顶层键 */
export function looseNameKeys(n: ts.TypeNode, decl: string): FieldRef[] {
  const out: FieldRef[] = [];
  const visit = (c: ts.Node): void => {
    if (ts.isConditionalTypeNode(c)) return visit(c.trueType), visit(c.falseType);
    if (ts.isLiteralTypeNode(c) && ts.isStringLiteral(c.literal)) out.push({ decl, field: c.literal.text });
    else if (ts.isTemplateLiteralTypeNode(c)) {
      if (c.head.text) out.push({ decl, field: c.head.text });
      for (const span of c.templateSpans) {
        visit(span.type);
        if (span.literal.text) out.push({ decl, field: span.literal.text });
      }
      return;
    }
    ts.forEachChild(c, visit);
  };
  visit(n);
  return out;
}

export const mentionsTypeParam = (n: ts.Node, paramName: string): boolean =>
  (ts.isIdentifier(n) && n.text === paramName) || !!ts.forEachChild(n, (c) => mentionsTypeParam(c, paramName));

/** 映射类型键重命名后的精确键集合；按约束里的每个键分别实例化 nameType，无法精确求值时返回 undefined */
export function evalMappedNameKeys(n: ts.MappedTypeNode, p: Proof): Set<string> | undefined {
  if (!n.nameType) return undefined;
  const cSet = n.typeParameter.constraint ? evalKeyType(n.typeParameter.constraint, new Map(), p) : undefined;
  if (!cSet) return evalKeyType(n.nameType, new Map(), p);
  const out = new Set<string>();
  for (const k of cSet) {
    const sub = evalKeyType(n.nameType, new Map([[n.typeParameter.name.text, new Set([k])]]), p);
    if (!sub) return undefined;
    sub.forEach((v) => out.add(v));
  }
  return out;
}

const unwrapType = (n: ts.TypeNode): ts.TypeNode => (ts.isParenthesizedTypeNode(n) ? unwrapType(n.type) : n);

/** 求映射类型键重命名后的字面量键集合：支持模板字面量类型、本地（含泛型）类型别名、联合、never 与可静态判定的条件类型 */
export function evalKeyType(n: ts.TypeNode, env: KeyEnv, p: Proof, seen: ReadonlySet<string> = new Set()): Set<string> | undefined {
  const t = unwrapType(n);
  if (t.kind === ts.SyntaxKind.NeverKeyword) return new Set();
  if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) return new Set([t.literal.text]);
  if (ts.isUnionTypeNode(t)) {
    const out = new Set<string>();
    for (const part of t.types) {
      const sub = evalKeyType(part, env, p, seen);
      if (!sub) return undefined;
      sub.forEach((k) => out.add(k));
    }
    return out;
  }
  if (ts.isTemplateLiteralTypeNode(t)) return evalTemplateKey(t, env, p, seen);
  if (ts.isConditionalTypeNode(t)) return evalCondKey(t, env, p, seen);
  return evalRefKey(t, env, p, seen);
}

function evalRefKey(n: ts.TypeNode, env: KeyEnv, p: Proof, seen: ReadonlySet<string>): Set<string> | undefined {
  if (!ts.isTypeReferenceNode(n) || !ts.isIdentifier(n.typeName)) return undefined;
  const name = n.typeName.text;
  if (env.has(name)) return new Set(env.get(name));
  if (seen.has(name)) return undefined;
  const alias = p.topTypeAlias(n.typeName);
  if (!alias) return undefined;
  const nextEnv = new Map<string, ReadonlySet<string>>();
  for (const [i, tp] of (alias.typeParameters ?? []).entries()) {
    const arg = n.typeArguments?.[i] ?? tp.default;
    const val = arg ? evalKeyType(arg, env, p, seen) : undefined;
    if (!val) return undefined;
    nextEnv.set(tp.name.text, val);
  }
  return evalKeyType(alias.type, nextEnv, p, new Set([...seen, name]));
}

function evalTemplateKey(n: ts.TemplateLiteralTypeNode, env: KeyEnv, p: Proof, seen: ReadonlySet<string>): Set<string> | undefined {
  let acc = [n.head.text];
  for (const span of n.templateSpans) {
    const sub = evalKeyType(span.type, env, p, seen);
    if (!sub) return undefined;
    acc = combineStrings(acc, [...sub]).map((x) => x + span.literal.text);
    if (!acc.length && sub.size) return undefined;
  }
  return new Set(acc);
}

const tupleElemType = (el: ts.TypeNode | ts.NamedTupleMember): ts.TypeNode => (ts.isNamedTupleMember(el) ? el.type : el);

function evalTupleCond(
  tuples: { check: ts.TupleTypeNode; ext: ts.TupleTypeNode },
  n: ts.ConditionalTypeNode,
  env: KeyEnv,
  p: Proof,
  seen: ReadonlySet<string>,
): Set<string> | undefined {
  if (tuples.check.elements.length !== tuples.ext.elements.length) return evalKeyType(n.falseType, env, p, seen);
  for (const [i, cEl] of tuples.check.elements.entries()) {
    const c = evalKeyType(tupleElemType(cEl), env, p, seen);
    const e = evalKeyType(tupleElemType(tuples.ext.elements[i]), env, p, seen);
    if (!c || !e) return undefined;
    if (![...c].every((k) => e.has(k))) return evalKeyType(n.falseType, env, p, seen);
  }
  return evalKeyType(n.trueType, env, p, seen);
}

function evalCondKey(n: ts.ConditionalTypeNode, env: KeyEnv, p: Proof, seen: ReadonlySet<string>): Set<string> | undefined {
  const checkNode = unwrapType(n.checkType);
  const extNode = unwrapType(n.extendsType);
  if (ts.isTupleTypeNode(checkNode) && ts.isTupleTypeNode(extNode))
    return evalTupleCond({ check: checkNode, ext: extNode }, n, env, p, seen);
  const check = evalKeyType(checkNode, env, p, seen);
  const ext = evalKeyType(extNode, env, p, seen);
  if (!check || !ext) return undefined;
  const naked = ts.isTypeReferenceNode(checkNode) && ts.isIdentifier(checkNode.typeName) && env.has(checkNode.typeName.text)
    ? checkNode.typeName.text
    : undefined;
  if (!naked) return evalKeyType([...check].every((c) => ext.has(c)) ? n.trueType : n.falseType, env, p, seen);
  const out = new Set<string>();
  for (const k of check) {
    const sub = evalKeyType(ext.has(k) ? n.trueType : n.falseType, new Map([...env, [naked, new Set([k])]]), p, seen);
    if (!sub) return undefined;
    sub.forEach((v) => out.add(v));
  }
  return out;
}
