// 下层登记口子调用方分析（module-registries.ts 的纯辅助模块）：
// 按词法作用域追踪模块代码对登记函数与登记对象方法（含多层嵌套与动态 import()）的真实调用，
// 只认 const 不可变绑定，报告被覆写/删除的方法，并区分对外导出名与本地声明名。
import { posix } from 'node:path';
import ts from 'typescript';
import { scriptKind } from './module-refs.js';

export type ParseCtx = { known: ReadonlySet<string>; read: (f: string) => string; texts: Map<string, string>; cache: Map<string, ts.SourceFile> };
export type SourceRef = { file: string; name: string };
export type ObjPath = { sources: SourceRef[]; localSources: SourceRef[]; path: string[] };
export type DiscoveredTarget = {
  owner: string; file: string; symbol: string;
  funcSources: SourceRef[]; localFuncSources: SourceRef[]; objPaths: ObjPath[];
};

type ObjNode = { keys?: string[]; children: Map<string, ObjNode> };
type Binding = { kind: 'node'; node: ObjNode } | { kind: 'ns'; file: string } | { kind: 'promise'; inner: { kind: 'ns'; file: string } };
type TargetIndex = {
  exportTargets: Map<string, ObjNode>; localTargets: Map<string, ObjNode>; fileExportNodes: Map<string, ObjNode[]>;
  watchedFiles: Set<string>; localFiles: Set<string>; watchedNames: string[]; importPathHints: string[];
};
type CallCtx = { file: string; parseCtx: ParseCtx; bindings: Map<ts.Symbol, Binding>; checker: ts.TypeChecker; index: TargetIndex };
type BindFn = (id: ts.Identifier, value: Binding | undefined) => void;
type MarkMutation = (binding: Binding | undefined) => void;

// 注释后的 token 交给 AST 预检确认。
const NAMESPACE_IMPORT = /\*\s*(?:as\b|\/[/*])/;
const DYNAMIC_IMPORT = /\bimport\s*(?:\(|\/[/*])/;
const OBJECT_ASSIGN = 'Object.assign';
const DEFINE_PROPERTIES = 'Object.defineProperties';
const KEY_PROP_MUTATORS = new Set(['Object.defineProperty', 'Reflect.set', 'Reflect.defineProperty', 'Reflect.deleteProperty']);

export const regKey = (owner: string, symbol: string) => owner + '\0' + symbol;
export const defKey = (owner: string, symbol: string, file: string) => `${owner}\0${symbol}\0${file}`;
export const refKey = (file: string, name: string) => file + '\0' + name;

/** 在给定文件集合内解析相对引用（兼容全项目与单元测试虚构文件） */
export function resolveIn(known: ReadonlySet<string>, from: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const raw = posix.normalize(posix.join(posix.dirname(from), spec.replace(/\?.*$/, ''))).replace(/\/$/, '');
  const stem = raw.replace(/\.(js|mjs|cjs|jsx)$/, '');
  return [raw, stem + '.ts', stem + '.tsx', stem + '.mts', stem + '.cts', raw + '.ts', raw + '.tsx', raw + '/index.ts', raw + '/index.tsx']
    .find((c) => known.has(c)) ?? null;
}

function getText(file: string, ctx: ParseCtx): string {
  const cached = ctx.texts.get(file);
  if (cached !== undefined) return cached;
  const text = ctx.read(file);
  ctx.texts.set(file, text);
  return text;
}

export function getSource(file: string, ctx: ParseCtx): ts.SourceFile {
  const cached = ctx.cache.get(file);
  if (cached) return cached;
  const options = { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone };
  // 只有调用方分析需要父节点，届时由 Program 的绑定器填充。
  const parsed = ts.createSourceFile(file, getText(file, ctx), options, false, scriptKind(file));
  ctx.cache.set(file, parsed);
  return parsed;
}

export function staticPropText(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return ts.isComputedPropertyName(name) && (ts.isStringLiteralLike(name.expression) || ts.isNumericLiteral(name.expression))
    ? name.expression.text
    : null;
}

export function unwrapExpr(expr: ts.Expression): ts.Expression {
  let cur = expr;
  while (
    ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) ||
    ts.isSatisfiesExpression(cur) || ts.isNonNullExpression(cur) || ts.isTypeAssertionExpression(cur)
  ) cur = cur.expression;
  return cur;
}

function ensureNode(map: Map<string, ObjNode>, key: string): ObjNode {
  const existing = map.get(key);
  if (existing) return existing;
  const node: ObjNode = { children: new Map() };
  map.set(key, node);
  return node;
}

function addNodePath(map: Map<string, ObjNode>, rk: string, path: readonly string[], key: string): ObjNode {
  const root = ensureNode(map, rk);
  let cur = root;
  for (const seg of path) cur = ensureNode(cur.children, seg);
  if (!cur.keys) cur.keys = [key];
  else if (!cur.keys.includes(key)) cur.keys.push(key);
  return root;
}

function recordExportNode(fileExportNodes: Map<string, ObjNode[]>, file: string, node: ObjNode) {
  const list = fileExportNodes.get(file);
  if (!list) fileExportNodes.set(file, [node]);
  else if (!list.includes(node)) list.push(node);
}

export function buildTargetIndex(discovered: readonly DiscoveredTarget[]): TargetIndex {
  const exportTargets = new Map<string, ObjNode>();
  const localTargets = new Map<string, ObjNode>();
  const fileExportNodes = new Map<string, ObjNode[]>();
  const watchedFiles = new Set<string>();
  const localFiles = new Set<string>();
  const names = new Set<string>();
  for (const d of discovered) {
    const key = defKey(d.owner, d.symbol, d.file);
    for (const src of d.funcSources) {
      recordExportNode(fileExportNodes, src.file, addNodePath(exportTargets, refKey(src.file, src.name), [], key));
      watchedFiles.add(src.file);
      names.add(src.name);
    }
    for (const src of d.localFuncSources) {
      addNodePath(localTargets, refKey(src.file, src.name), [], key);
      localFiles.add(src.file);
    }
    for (const p of d.objPaths) {
      for (const src of p.sources) {
        recordExportNode(fileExportNodes, src.file, addNodePath(exportTargets, refKey(src.file, src.name), p.path, key));
        watchedFiles.add(src.file);
        names.add(src.name);
      }
      for (const src of p.localSources) {
        addNodePath(localTargets, refKey(src.file, src.name), p.path, key);
        localFiles.add(src.file);
      }
    }
  }
  const importPathHints = new Set<string>();
  for (const file of watchedFiles) {
    const stem = posix.basename(file, posix.extname(file));
    importPathHints.add(stem);
    if (stem === 'index') importPathHints.add(posix.basename(posix.dirname(file)));
  }
  return { exportTargets, localTargets, fileExportNodes, watchedFiles, localFiles, watchedNames: [...names], importPathHints: [...importPathHints] };
}

const lookupExportRef = (file: string, name: string, index: TargetIndex): Binding | undefined => {
  const node = index.exportTargets.get(refKey(file, name));
  return node ? { kind: 'node', node } : undefined;
};
const lookupLocalRef = (file: string, name: string, index: TargetIndex): Binding | undefined => {
  const node = index.localTargets.get(refKey(file, name));
  return node ? { kind: 'node', node } : undefined;
};
function memberBindingOf(base: Binding, member: string, index: TargetIndex): Binding | undefined {
  if (base.kind === 'node') {
    const child = base.node.children.get(member);
    return child ? { kind: 'node', node: child } : undefined;
  }
  return base.kind === 'ns' ? lookupExportRef(base.file, member, index) : undefined;
}

/** 复用 AST 和词法绑定所需的检查器，按文件隔离没有静态 import/export 的脚本作用域。 */
function checkerFor(files: string[], ctx: ParseCtx): ts.TypeChecker {
  const roots = new Set(files);
  const host: ts.CompilerHost = {
    getSourceFile: (file, options) => {
      const source = ctx.cache.get(file);
      if (source && typeof options !== 'number') options.setExternalModuleIndicator?.(source);
      return source;
    },
    fileExists: (f) => roots.has(f),
    readFile: () => undefined,
    writeFile: () => undefined,
    getDefaultLibFileName: () => 'lib.d.ts',
    getCurrentDirectory: () => '',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  };
  const options = { noLib: true, noResolve: true, allowJs: true, moduleDetection: ts.ModuleDetectionKind.Force };
  return ts.createProgram(files, options, host).getTypeChecker();
}

function dynamicImportTarget(expr: ts.Expression, file: string, ctx: ParseCtx, index: TargetIndex): string | null {
  if (!ts.isCallExpression(expr) || expr.expression.kind !== ts.SyntaxKind.ImportKeyword || expr.arguments.length < 1)
    return null;
  const arg = unwrapExpr(expr.arguments[0]);
  if (!ts.isStringLiteralLike(arg)) return null;
  const target = resolveIn(ctx.known, file, arg.text);
  return target && index.watchedFiles.has(target) ? target : null;
}

/** 属性键只采信字面量或同文件内 const 字面量别名。 */
function evalConstKey(expr: ts.Expression, c: CallCtx, seen = new Set<ts.Symbol>()): string | null {
  const cur = unwrapExpr(expr);
  if (ts.isStringLiteralLike(cur) || ts.isNumericLiteral(cur)) return cur.text;
  if (!ts.isIdentifier(cur)) return null;
  const sym = c.checker.getSymbolAtLocation(cur);
  if (!sym || seen.has(sym) || sym.declarations?.length !== 1) return null;
  const d = sym.declarations[0];
  if (
    !ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name) || !d.initializer ||
    !ts.isVariableDeclarationList(d.parent) || !isConstList(d.parent) || d.getSourceFile().fileName !== c.file
  ) return null;
  return evalConstKey(d.initializer, c, new Set([...seen, sym]));
}

function evalPropName(name: ts.PropertyName, c: CallCtx): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) return name.text;
  return ts.isComputedPropertyName(name) ? evalConstKey(name.expression, c) : null;
}

function memberAccess(expr: ts.Expression, c: CallCtx): { base: ts.Expression; key: string | null } | undefined {
  if (ts.isPropertyAccessExpression(expr)) return { base: expr.expression, key: expr.name.text };
  if (ts.isElementAccessExpression(expr)) return { base: expr.expression, key: evalConstKey(expr.argumentExpression, c) };
  return undefined;
}

function isInGlobalAugmentation(decl: ts.Declaration): boolean {
  for (let node = decl.parent; node; node = node.parent) {
    if (ts.isModuleDeclaration(node) && (node.flags & ts.NodeFlags.GlobalAugmentation) !== 0) return true;
  }
  return false;
}

function builtinMethod(expr: ts.Expression, c: CallCtx): string | undefined {
  const access = memberAccess(unwrapExpr(expr), c);
  if (!access || access.key === null) return undefined;
  const base = unwrapExpr(access.base);
  if (!ts.isIdentifier(base) || (base.text !== 'Object' && base.text !== 'Reflect')) return undefined;
  const sym = c.checker.getSymbolAtLocation(base);
  if (sym?.declarations?.some((d) => d.getSourceFile().fileName === c.file && !isInGlobalAugmentation(d)))
    return undefined;
  return `${base.text}.${access.key}`;
}

function resolveCallBinding(call: ts.CallExpression, c: CallCtx): Binding | undefined {
  const dynTarget = dynamicImportTarget(call, c.file, c.parseCtx, c.index);
  if (dynTarget) return { kind: 'promise', inner: { kind: 'ns', file: dynTarget } };
  if (call.arguments.length && builtinMethod(call.expression, c) === OBJECT_ASSIGN) {
    const target = resolveExprBinding(call.arguments[0], c);
    if (target?.kind !== 'promise') return target;
  }
}

function resolveExprBinding(expr: ts.Expression, c: CallCtx): Binding | undefined {
  const cur = unwrapExpr(expr);
  if (ts.isAwaitExpression(cur)) {
    const inner = resolveExprBinding(cur.expression, c);
    return inner?.kind === 'promise' ? inner.inner : inner;
  }
  if (ts.isCallExpression(cur)) return resolveCallBinding(cur, c);
  if (ts.isIdentifier(cur)) {
    const sym = c.checker.getSymbolAtLocation(cur);
    return sym ? c.bindings.get(sym) : undefined;
  }
  const access = memberAccess(cur, c);
  if (!access || access.key === null) return undefined;
  const base = resolveExprBinding(access.base, c);
  return base ? memberBindingOf(base, access.key, c.index) : undefined;
}

/** 拆出 import 语句里的目标绑定，返回是否至少命中一处（只查对外导出表，不碰本地声明表） */
function visitImportBindings(file: string, stmt: ts.ImportDeclaration, ctx: ParseCtx, index: TargetIndex, onMatch: BindFn): boolean {
  if (!ts.isStringLiteral(stmt.moduleSpecifier)) return false;
  const clause = stmt.importClause;
  if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return false;
  const target = resolveIn(ctx.known, file, stmt.moduleSpecifier.text);
  if (!target || !index.watchedFiles.has(target)) return false;
  let hit = false;
  if (clause.name) {
    const found = lookupExportRef(target, 'default', index);
    if (found) { onMatch(clause.name, found); hit = true; }
  }
  const named = clause.namedBindings;
  if (named && ts.isNamespaceImport(named)) { onMatch(named.name, { kind: 'ns', file: target }); return true; }
  if (named && ts.isNamedImports(named)) {
    for (const el of named.elements) {
      if (el.isTypeOnly) continue;
      const found = lookupExportRef(target, (el.propertyName ?? el.name).text, index);
      if (found) { onMatch(el.name, found); hit = true; }
    }
  }
  return hit;
}

/** 轻量 AST 预检：只有真正引入目标导出、动态 import 目标文件或自身定义目标的文件才建 TypeChecker */
function hasRelevantBinding(file: string, source: ts.SourceFile, ctx: ParseCtx, index: TargetIndex): boolean {
  if (index.localFiles.has(file)) return true;
  const noop: BindFn = () => undefined;
  if (source.statements.some((s) => ts.isImportDeclaration(s) && visitImportBindings(file, s, ctx, index, noop))) return true;
  if (!DYNAMIC_IMPORT.test(source.text)) return false;
  const visit = (n: ts.Node): true | undefined => {
    if (ts.isCallExpression(n) && dynamicImportTarget(n, file, ctx, index)) return true;
    return ts.forEachChild(n, visit);
  };
  return visit(source) === true;
}

const isConstList = (list: ts.VariableDeclarationList) => (list.flags & ts.NodeFlags.Const) !== 0;

function seedBindingIdents(file: string, name: ts.BindingName, bind: BindFn, index: TargetIndex) {
  if (ts.isIdentifier(name)) {
    bind(name, lookupLocalRef(file, name.text, index));
    return;
  }
  for (const el of name.elements) if (!ts.isOmittedExpression(el)) seedBindingIdents(file, el.name, bind, index);
}

function seedLocalDecl(file: string, stmt: ts.Statement, bind: BindFn, index: TargetIndex) {
  if (ts.isVariableStatement(stmt)) {
    if (!isConstList(stmt.declarationList)) return;
    for (const d of stmt.declarationList.declarations) seedBindingIdents(file, d.name, bind, index);
  } else if (ts.isFunctionDeclaration(stmt) && stmt.name) bind(stmt.name, lookupLocalRef(file, stmt.name.text, index));
}

function seedBindings(file: string, source: ts.SourceFile, ctx: ParseCtx, c: CallCtx) {
  const bind: BindFn = (id, value) => {
    const sym = value ? c.checker.getSymbolAtLocation(id) : undefined;
    if (sym && value) c.bindings.set(sym, value);
  };
  for (const stmt of source.statements) {
    if (ts.isImportDeclaration(stmt)) visitImportBindings(file, stmt, ctx, c.index, bind);
    else if (c.index.localFiles.has(file)) seedLocalDecl(file, stmt, bind, c.index);
  }
}

function applyBindingPattern(name: ts.BindingName, initBinding: Binding, c: CallCtx): boolean {
  if (ts.isIdentifier(name)) {
    const sym = c.checker.getSymbolAtLocation(name);
    if (!sym || c.bindings.has(sym)) return false;
    c.bindings.set(sym, initBinding);
    return true;
  }
  if (!ts.isObjectBindingPattern(name) || initBinding.kind === 'promise') return false;
  let changed = false;
  for (const el of name.elements) {
    if (el.dotDotDotToken) continue;
    const keyText = el.propertyName ? evalPropName(el.propertyName, c) : ts.isIdentifier(el.name) ? el.name.text : null;
    if (!keyText) continue;
    const member = memberBindingOf(initBinding, keyText, c.index);
    if (member && applyBindingPattern(el.name, member, c)) changed = true;
  }
  return changed;
}

/** 仅追踪同文件内 const 不可变绑定的别名与解构，绝不追踪可改写的 let / var 声明 */
function propagateBindings(source: ts.SourceFile, c: CallCtx) {
  const decls: ts.VariableDeclaration[] = [];
  const collect = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && n.initializer && ts.isVariableDeclarationList(n.parent) && isConstList(n.parent))
      decls.push(n);
    ts.forEachChild(n, collect);
  };
  collect(source);
  let changed = true;
  while (changed) {
    changed = false;
    for (const decl of decls) {
      const initBinding = decl.initializer ? resolveExprBinding(decl.initializer, c) : undefined;
      if (initBinding && applyBindingPattern(decl.name, initBinding, c)) changed = true;
    }
  }
}

function collectNodeKeys(node: ObjNode, out: Set<string>) {
  if (node.keys) for (const k of node.keys) out.add(k);
  for (const child of node.children.values()) collectNodeKeys(child, out);
}

function collectBindingKeys(binding: Binding, index: TargetIndex, out: Set<string>) {
  if (binding.kind === 'node') collectNodeKeys(binding.node, out);
  else if (binding.kind === 'ns') {
    for (const node of index.fileExportNodes.get(binding.file) ?? []) collectNodeKeys(node, out);
  }
}

function markMember(base: Binding, key: string | null, c: CallCtx, mark: MarkMutation) {
  if (key !== null) mark(memberBindingOf(base, key, c.index));
  else if (base.kind === 'ns') mark(base);
  else if (base.kind === 'node') {
    for (const child of base.node.children.values()) mark({ kind: 'node', node: child });
  }
}

function markAssignedTarget(lhs: ts.Expression, c: CallCtx, mark: MarkMutation) {
  const cur = unwrapExpr(lhs);
  if (ts.isObjectLiteralExpression(cur)) {
    for (const p of cur.properties) {
      if (ts.isPropertyAssignment(p)) markAssignedTarget(p.initializer, c, mark);
      else if (ts.isSpreadAssignment(p)) markAssignedTarget(p.expression, c, mark);
    }
    return;
  }
  if (ts.isArrayLiteralExpression(cur)) {
    for (const el of cur.elements) {
      if (ts.isSpreadElement(el)) markAssignedTarget(el.expression, c, mark);
      else if (!ts.isOmittedExpression(el)) markAssignedTarget(el, c, mark);
    }
    return;
  }
  const access = memberAccess(cur, c);
  const base = access && resolveExprBinding(access.base, c);
  if (base && access) markMember(base, access.key, c, mark);
}

function markObjectLiteralProps(target: Binding, obj: ts.ObjectLiteralExpression, c: CallCtx, mark: MarkMutation) {
  for (const prop of obj.properties) {
    const key = ts.isSpreadAssignment(prop) ? null : evalPropName(prop.name, c);
    markMember(target, key, c, mark);
    if (key === null) return;
  }
}

function markMutatingCall(call: ts.CallExpression, c: CallCtx, mark: MarkMutation) {
  const [first, second] = call.arguments;
  if (!first) return;
  const method = builtinMethod(call.expression, c);
  if (!method) return;
  const target = resolveExprBinding(first, c);
  if (!target || target.kind === 'promise') return;
  if (KEY_PROP_MUTATORS.has(method)) return markMember(target, second ? evalConstKey(second, c) : null, c, mark);
  if (method !== OBJECT_ASSIGN && method !== DEFINE_PROPERTIES) return;
  const sources = method === DEFINE_PROPERTIES ? call.arguments.slice(1, 2) : call.arguments.slice(1);
  for (const arg of sources) {
    const src = unwrapExpr(arg);
    if (!ts.isObjectLiteralExpression(src)) return markMember(target, null, c, mark);
    markObjectLiteralProps(target, src, c, mark);
  }
}

const isAssignmentOp = (kind: ts.SyntaxKind) => kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
const isUpdateOp = (kind: ts.SyntaxKind) => kind === ts.SyntaxKind.PlusPlusToken || kind === ts.SyntaxKind.MinusMinusToken;

function assignedTarget(n: ts.Node): ts.Expression | undefined {
  if (ts.isBinaryExpression(n) && isAssignmentOp(n.operatorToken.kind)) return n.left;
  if (ts.isDeleteExpression(n)) return n.expression;
  if ((ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && isUpdateOp(n.operator)) return n.operand;
  if ((ts.isForOfStatement(n) || ts.isForInStatement(n)) && !ts.isVariableDeclarationList(n.initializer)) return n.initializer;
}

function mightReferenceRegistry(file: string, text: string, index: TargetIndex): boolean {
  if (!text.includes('import')) return false;
  if (!index.watchedNames.some((name) => text.includes(name)) && !NAMESPACE_IMPORT.test(text) &&
    !DYNAMIC_IMPORT.test(text) && !index.watchedNames.includes('default') && !text.includes('\\u')) return false;
  // 相对路径可从当前文件目录继承目标目录名，例如从子目录 import '..'。
  return index.importPathHints.some((hint) => text.includes(hint) || file.includes(hint)) || text.includes('\\');
}

function scanCallsInFile(source: ts.SourceFile, c: CallCtx) {
  const called = new Set<string>();
  const mutated = new Map<ts.Node, Set<string>>();
  const markAt = (n: ts.Node): MarkMutation => (binding) => {
    if (!binding) return;
    const keys = mutated.get(n) ?? new Set<string>();
    collectBindingKeys(binding, c.index, keys);
    mutated.set(n, keys);
  };
  const visit = (n: ts.Node) => {
    if (ts.isCallExpression(n)) {
      markMutatingCall(n, c, markAt(n));
      const target = resolveExprBinding(n.expression, c);
      if (target?.kind === 'node' && target.node.keys) for (const key of target.node.keys) called.add(key);
    } else {
      const target = assignedTarget(n);
      if (target) markAssignedTarget(target, c, markAt(n));
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  const mutations = [...mutated].flatMap(([n, keys]) => [...keys].map((key) => {
    called.delete(key);
    return { key, line: source.getLineAndCharacterOfPosition(n.getStart(source)).line + 1 };
  }));
  return { file: c.file, called, mutations };
}

export function scanCallers(files: readonly string[], ctx: ParseCtx, index: TargetIndex) {
  if (!index.watchedFiles.size && !index.localFiles.size) return [];
  const relevant = files.filter((file) => {
    if (!index.localFiles.has(file) && !mightReferenceRegistry(file, getText(file, ctx), index)) return false;
    return hasRelevantBinding(file, getSource(file, ctx), ctx, index);
  });
  if (!relevant.length) return [];
  const checker = checkerFor(relevant, ctx);
  return relevant.map((file) => {
    const source = getSource(file, ctx);
    const c: CallCtx = { file, parseCtx: ctx, bindings: new Map(), checker, index };
    seedBindings(file, source, ctx, c);
    propagateBindings(source, c);
    return scanCallsInFile(source, c);
  });
}
