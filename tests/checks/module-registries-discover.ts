// 下层登记口子导出与值定义静态追踪（module-registries.ts 的纯辅助模块）：
// 静态解析模块的值导出、默认导出、命名空间导出、解构声明导出、本地变量间接导出与对象展开；
import ts from 'typescript';
import {
  getSource,
  refKey,
  resolveIn,
  staticPropText,
  unwrapExpr,
  type ParseCtx,
  type SourceRef,
} from './module-registries-calls.js';

type ExportOrigin =
  | { kind: 'local'; localName: string; node: ts.Node }
  | { kind: 'defaultExpr'; expr: ts.Expression; node: ts.Node }
  | { kind: 'defaultDecl'; node: ts.Node }
  | { kind: 'reexport'; target: string; name: string; node: ts.Node }
  | { kind: 'namespace'; target: string | null; spec: string; node: ts.Node }
  | { kind: 'unresolved'; spec: string; node: ts.Node };
type UnresolvedStar = { file: string; spec: string; node: ts.Node };
type FileExports = { exports: Map<string, ExportOrigin>; unresolvedStars: UnresolvedStar[] };
type ResolvedValue = {
  kind: 'value'; file: string; name: string; node: ts.Node; init?: ts.Expression;
  sources: SourceRef[]; localSources: SourceRef[]; nonCallable?: boolean;
};
export type ResolvedNs = { kind: 'namespace'; file: string; target: string | null; spec: string; node: ts.Node; sources: SourceRef[]; localSources: SourceRef[] };
export type ResolvedExport =
  | ResolvedValue
  | ResolvedNs
  | { kind: 'unresolved'; file: string; spec: string; node: ts.Node }
  | { kind: 'unclear'; file: string; node: ts.Node; reason: string };
type LocalUnclear = { file: string; line: number; reason: string };
type ObjectPropInfo = {
  file: string; line: number; node: ts.Node; init?: ts.Expression;
  nestedObj?: { obj: ts.ObjectLiteralExpression; file: string }; nestedNs?: ResolvedNs;
  sources: SourceRef[]; localSources: SourceRef[]; nonCallable: boolean; unclear?: LocalUnclear;
};
type CollectState = { props: Map<string, ObjectPropInfo>; unclear: LocalUnclear[]; seen: Set<string> };
type PathStep = { kind: 'prop'; key: string } | { kind: 'index'; index: number };
type BindingHit = { node: ts.Node; path: PathStep[]; unclear?: string };
type VarDecl = { kind: 'var'; decl: ts.VariableDeclaration; hit: BindingHit; isConst: boolean };
type LocalDecl = VarDecl | { kind: 'decl'; node: ts.FunctionDeclaration | ts.ClassDeclaration | ts.EnumDeclaration };
type StepOpts = { file: string; node: ts.Node; strict: boolean };
type ExportCollect = { out: Map<string, ExportOrigin>; starTargets: { target: string; node: ts.Node }[]; unresolvedStars: UnresolvedStar[] };

export const isRegisterFuncName = (name: string) => /^register[A-Z]/.test(name);
export const isRegisterMethodName = (name: string) => name === 'register' || /^register[A-Z]/.test(name);
export function lineOf(node: ts.Node, file: string, ctx: ParseCtx): number {
  const source = getSource(file, ctx);
  return source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
}
const NON_CALLABLE_IDENTS = new Set(['undefined', 'NaN', 'Infinity']);
type ImportedRef = { target: string | null; spec: string; node: ts.Node };
type FileImports = { named: Map<string, ImportedRef & { name: string }>; namespaces: Map<string, ImportedRef> };
const importsCache = new WeakMap<ts.SourceFile, FileImports>();

export function unwrapObjectLiteral(expr: ts.Expression): ts.ObjectLiteralExpression | null {
  let cur = unwrapExpr(expr);
  if (
    ts.isCallExpression(cur) && ts.isPropertyAccessExpression(cur.expression) &&
    ts.isIdentifier(cur.expression.expression) && cur.expression.expression.text === 'Object' &&
    cur.expression.name.text === 'freeze' && cur.arguments.length === 1
  ) cur = unwrapExpr(cur.arguments[0]);
  return ts.isObjectLiteralExpression(cur) ? cur : null;
}

const propertyNameOf = (prop: ts.ObjectLiteralElementLike): string | null =>
  ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop) || ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop)
    ? staticPropText(prop.name)
    : null;

const isMemberAccess = (expr: ts.Expression) =>
  ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr);

const isTraceableRef = (expr: ts.Expression) =>
  (ts.isIdentifier(expr) && !NON_CALLABLE_IDENTS.has(expr.text)) || isMemberAccess(expr);

function isDefinitelyNonCallableExpr(expr: ts.Expression): boolean {
  const cur = unwrapExpr(expr);
  if (unwrapObjectLiteral(cur)) return true;
  if (
    ts.isNumericLiteral(cur) || ts.isBigIntLiteral(cur) || ts.isStringLiteral(cur) ||
    ts.isNoSubstitutionTemplateLiteral(cur) || ts.isTemplateExpression(cur) || ts.isRegularExpressionLiteral(cur) ||
    ts.isArrayLiteralExpression(cur) || ts.isClassExpression(cur) ||
    ts.isPrefixUnaryExpression(cur) || ts.isTypeOfExpression(cur) || ts.isVoidExpression(cur)
  ) return true;
  if (cur.kind === ts.SyntaxKind.TrueKeyword || cur.kind === ts.SyntaxKind.FalseKeyword || cur.kind === ts.SyntaxKind.NullKeyword) return true;
  return ts.isIdentifier(cur) && NON_CALLABLE_IDENTS.has(cur.text);
}

export function isDefinitelyNonCallableDecl(decl: ResolvedValue): boolean {
  if (decl.nonCallable !== undefined) return decl.nonCallable;
  if (ts.isClassDeclaration(decl.node) || ts.isEnumDeclaration(decl.node)) return true;
  if (ts.isFunctionDeclaration(decl.node) || ts.isMethodDeclaration(decl.node) || ts.isGetAccessorDeclaration(decl.node)) return false;
  return decl.init ? isDefinitelyNonCallableExpr(decl.init) : false;
}

function importsIn(file: string, ctx: ParseCtx): FileImports {
  const source = getSource(file, ctx);
  const cached = importsCache.get(source);
  if (cached) return cached;
  const named: FileImports['named'] = new Map();
  const namespaces: FileImports['namespaces'] = new Map();
  for (const stmt of source.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const clause = stmt.importClause;
    if (!clause || clause.phaseModifier === ts.SyntaxKind.TypeKeyword) continue;
    const spec = stmt.moduleSpecifier.text;
    const target = resolveIn(ctx.known, file, spec);
    if (clause.name) named.set(clause.name.text, { target, spec, name: 'default', node: clause.name });
    const bindings = clause.namedBindings;
    if (!bindings) continue;
    if (ts.isNamespaceImport(bindings)) namespaces.set(bindings.name.text, { target, spec, node: bindings });
    else if (ts.isNamedImports(bindings)) {
      for (const el of bindings.elements)
        if (!el.isTypeOnly) named.set(el.name.text, { target, spec, name: (el.propertyName ?? el.name).text, node: el });
    }
  }
  const found = { named, namespaces };
  importsCache.set(source, found);
  return found;
}

const hasModifier = (n: ts.Statement, kind: ts.SyntaxKind) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === kind);

function collectBindingIdents(name: ts.BindingName, out: ts.Identifier[]) {
  if (ts.isIdentifier(name)) { out.push(name); return; }
  for (const el of name.elements) if (!ts.isOmittedExpression(el)) collectBindingIdents(el.name, out);
}

function declaredValueExports(stmt: ts.Statement, out: Map<string, ExportOrigin>) {
  if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
    out.set('default', { kind: 'defaultExpr', expr: stmt.expression, node: stmt });
    return;
  }
  if (!hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) return;
  if (ts.isVariableStatement(stmt)) {
    for (const d of stmt.declarationList.declarations) {
      const idents: ts.Identifier[] = [];
      collectBindingIdents(d.name, idents);
      for (const id of idents) out.set(id.text, { kind: 'local', localName: id.text, node: id });
    }
    return;
  }
  if (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) {
    if (hasModifier(stmt, ts.SyntaxKind.DefaultKeyword))
      out.set('default', stmt.name ? { kind: 'local', localName: stmt.name.text, node: stmt } : { kind: 'defaultDecl', node: stmt });
    else if (stmt.name) out.set(stmt.name.text, { kind: 'local', localName: stmt.name.text, node: stmt });
  }
}

function collectExportDecl(file: string, stmt: ts.ExportDeclaration, ctx: ParseCtx, acc: ExportCollect) {
  if (stmt.isTypeOnly) return;
  const spec = stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : null;
  const target = spec ? resolveIn(ctx.known, file, spec) : null;
  if (!stmt.exportClause) {
    if (target) acc.starTargets.push({ target, node: stmt });
    else if (spec) acc.unresolvedStars.push({ file, spec, node: stmt });
    return;
  }
  if (ts.isNamespaceExport(stmt.exportClause)) {
    acc.out.set(stmt.exportClause.name.text, { kind: 'namespace', target, spec: spec ?? '', node: stmt.exportClause });
    return;
  }
  if (!ts.isNamedExports(stmt.exportClause)) return;
  for (const el of stmt.exportClause.elements) {
    if (el.isTypeOnly) continue;
    const orig = (el.propertyName ?? el.name).text;
    const origin: ExportOrigin = spec
      ? target ? { kind: 'reexport', target, name: orig, node: el } : { kind: 'unresolved', spec, node: el }
      : { kind: 'local', localName: orig, node: el };
    acc.out.set(el.name.text, origin);
  }
}

const exportsCache = new WeakMap<ts.SourceFile, ExportCollect>();
function directExportsOf(file: string, ctx: ParseCtx): ExportCollect {
  const source = getSource(file, ctx);
  const cached = exportsCache.get(source);
  if (cached) return cached;
  const acc: ExportCollect = { out: new Map(), starTargets: [], unresolvedStars: [] };
  for (const stmt of source.statements) {
    if (ts.isExportDeclaration(stmt)) collectExportDecl(file, stmt, ctx, acc);
    else declaredValueExports(stmt, acc.out);
  }
  exportsCache.set(source, acc);
  return acc;
}

/** 收集所有值导出，星号重导出按本次经过的环路展开，并跳过 default。 */
export function valueExportsOf(file: string, ctx: ParseCtx, seenFiles = new Set<string>()): FileExports {
  if (seenFiles.has(file)) return { exports: new Map(), unresolvedStars: [] };
  const acc = directExportsOf(file, ctx);
  if (!acc.starTargets.length) return { exports: acc.out, unresolvedStars: acc.unresolvedStars };
  const nextSeen = new Set([...seenFiles, file]);
  const out: FileExports = { exports: new Map(acc.out), unresolvedStars: [...acc.unresolvedStars] };
  for (const star of acc.starTargets) {
    const inner = valueExportsOf(star.target, ctx, nextSeen);
    out.unresolvedStars.push(...inner.unresolvedStars);
    for (const name of inner.exports.keys())
      if (name !== 'default' && !out.exports.has(name)) out.exports.set(name, { kind: 'reexport', target: star.target, name, node: star.node });
  }
  return out;
}

function wrapBindingStep(el: ts.BindingElement, target: string, inner: BindingHit, step: PathStep | null): BindingHit {
  if (inner.unclear) return inner;
  if (el.dotDotDotToken) return { node: el, path: [], unclear: `解构剩余绑定无法静态确定：${target}` };
  if (el.initializer) return { node: el, path: [], unclear: `带默认值的解构绑定无法静态确定：${target}` };
  if (!step) return { node: el, path: [], unclear: `动态属性名解构无法静态确定：${target}` };
  return { node: inner.node, path: [step, ...inner.path] };
}

function evalStaticKey(file: string, expr: ts.Expression, ctx: ParseCtx, seen = new Set<string>()): string | null {
  const cur = unwrapExpr(expr);
  if (ts.isStringLiteralLike(cur) || ts.isNumericLiteral(cur)) return cur.text;
  if (!ts.isIdentifier(cur)) return null;
  const k = 'key\0' + refKey(file, cur.text);
  if (seen.has(k)) return null;
  const found = findLocalValueDecl(file, cur.text, ctx);
  if (found?.kind === 'var' && found.isConst && ts.isIdentifier(found.decl.name) && found.decl.initializer)
    return evalStaticKey(file, found.decl.initializer, ctx, new Set([...seen, k]));
  return null;
}

function findBindingPath(pattern: ts.BindingName, target: string, file: string, ctx: ParseCtx): BindingHit | null {
  if (ts.isIdentifier(pattern)) return pattern.text === target ? { node: pattern, path: [] } : null;
  if (ts.isArrayBindingPattern(pattern)) {
    for (let i = 0; i < pattern.elements.length; i++) {
      const el = pattern.elements[i];
      if (ts.isOmittedExpression(el)) continue;
      const inner = findBindingPath(el.name, target, file, ctx);
      if (inner) return wrapBindingStep(el, target, inner, { kind: 'index', index: i });
    }
    return null;
  }
  for (const el of pattern.elements) {
    const inner = findBindingPath(el.name, target, file, ctx);
    if (!inner) continue;
    const key = el.propertyName
      ? ts.isComputedPropertyName(el.propertyName) ? evalStaticKey(file, el.propertyName.expression, ctx) : staticPropText(el.propertyName)
      : ts.isIdentifier(el.name) ? el.name.text : null;
    return wrapBindingStep(el, target, inner, key ? { kind: 'prop', key } : null);
  }
  return null;
}

function findLocalValueDecl(file: string, localName: string, ctx: ParseCtx): LocalDecl | null {
  for (const stmt of getSource(file, ctx).statements) {
    if (ts.isVariableStatement(stmt)) {
      const isConst = (stmt.declarationList.flags & ts.NodeFlags.Const) !== 0;
      for (const decl of stmt.declarationList.declarations) {
        const hit = findBindingPath(decl.name, localName, file, ctx);
        if (hit) return { kind: 'var', decl, hit, isConst };
      }
    } else if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name?.text === localName) {
      return { kind: 'decl', node: stmt };
    }
  }
  return null;
}

const prependRef = (res: ResolvedExport, selfRef: SourceRef): ResolvedExport =>
  res.kind === 'unresolved' || res.kind === 'unclear' ? res : { ...res, sources: [selfRef, ...res.sources] };
const prependLocal = (res: ResolvedExport, selfLocal: SourceRef): ResolvedExport =>
  res.kind === 'unresolved' || res.kind === 'unclear' ? res : { ...res, localSources: [selfLocal, ...res.localSources] };

function stepIndex(base: ResolvedExport | null, idx: number, opts: StepOpts, ctx: ParseCtx, seen: Set<string>): ResolvedExport {
  if (!base) return { kind: 'unclear', file: opts.file, node: opts.node, reason: `数组解构来源无法静态确定：[${idx}]` };
  if (base.kind === 'unclear' || base.kind === 'unresolved') return base;
  const arr = base.kind === 'value' && base.init ? unwrapExpr(base.init) : null;
  if (!arr || !ts.isArrayLiteralExpression(arr))
    return { kind: 'unclear', file: opts.file, node: opts.node, reason: `数组解构来源不是静态数组字面量：[${idx}]` };
  const spread = arr.elements.slice(0, idx + 1).find(ts.isSpreadElement);
  if (spread) return { kind: 'unclear', file: base.file, node: spread, reason: `数组解构包含展开元素无法静态确定：[${idx}]` };
  const el = arr.elements[idx];
  if (!el || ts.isOmittedExpression(el))
    return { kind: 'value', file: base.file, name: String(idx), node: arr, sources: [], localSources: [], nonCallable: true };
  const unwrapped = unwrapExpr(el);
  if (isTraceableRef(unwrapped)) {
    const traced = resolveExpr(base.file, unwrapped, ctx, seen, false);
    if (traced) return traced;
  }
  return { kind: 'value', file: base.file, name: String(idx), node: el, init: el, sources: [], localSources: [] };
}

function stepNsProperty(base: ResolvedNs, propName: string, opts: StepOpts, ctx: ParseCtx, seen: Set<string>): ResolvedExport {
  if (!base.target) return { kind: 'unclear', file: base.file, node: base.node, reason: `命名空间指向未知模块 '${base.spec}'` };
  const def = traceExport(base.target, propName, ctx, seen);
  if (def) return def;
  const stars = valueExportsOf(base.target, ctx).unresolvedStars;
  if (stars.length) return { kind: 'unclear', file: stars[0].file, node: stars[0].node, reason: `命名空间内存在无法解析的 export * from '${stars[0].spec}'` };
  return { kind: 'value', file: opts.file, name: propName, node: opts.node, sources: [], localSources: [], nonCallable: true };
}

function stepProperty(base: ResolvedExport | null, propName: string, opts: StepOpts, ctx: ParseCtx, seen: Set<string>): ResolvedExport | null {
  if (!base) return opts.strict ? { kind: 'unclear', file: opts.file, node: opts.node, reason: `解构或属性来源无法静态确定：.${propName}` } : null;
  if (base.kind === 'unclear' || base.kind === 'unresolved') return base;
  if (base.kind === 'namespace') return stepNsProperty(base, propName, opts, ctx, seen);
  const obj = base.init ? unwrapObjectLiteral(base.init) : null;
  if (!obj) return opts.strict ? { kind: 'unclear', file: opts.file, node: opts.node, reason: `解构来源不是静态对象字面量或命名空间：.${propName}` } : null;
  const collected = collectObjectProps(obj, base.file, ctx, seen);
  if (collected.unclear.length) return { kind: 'unclear', file: opts.file, node: opts.node, reason: collected.unclear[0].reason };
  const info = collected.props.get(propName);
  if (!info) return { kind: 'value', file: base.file, name: propName, node: obj, sources: [], localSources: [], nonCallable: true };
  if (info.unclear) return { kind: 'unclear', file: info.unclear.file, node: info.node, reason: info.unclear.reason };
  if (info.nestedNs) return info.nestedNs;
  return {
    kind: 'value', file: info.nestedObj?.file ?? info.file, name: propName, node: info.node, init: info.nestedObj?.obj ?? info.init,
    sources: info.sources, localSources: info.localSources, nonCallable: info.nestedObj ? true : info.nonCallable,
  };
}

function stepElement(
  base: ResolvedExport | null, cur: ts.ElementAccessExpression, opts: StepOpts, ctx: ParseCtx, seen: Set<string>,
): ResolvedExport | null {
  const key = evalStaticKey(opts.file, cur.argumentExpression, ctx);
  if (key === null) return { kind: 'unclear', file: opts.file, node: cur, reason: `动态下标访问无法静态确定：${cur.getText(getSource(opts.file, ctx))}` };
  const init = base?.kind === 'value' && base.init ? unwrapExpr(base.init) : null;
  if (init && ts.isArrayLiteralExpression(init) && /^\d+$/.test(key)) return stepIndex(base, Number(key), opts, ctx, seen);
  return stepProperty(base, key, opts, ctx, seen);
}

function resolveExpr(file: string, expr: ts.Expression, ctx: ParseCtx, seen: Set<string>, strict: boolean): ResolvedExport | null {
  const cur = unwrapExpr(expr);
  if (ts.isIdentifier(cur)) {
    return NON_CALLABLE_IDENTS.has(cur.text)
      ? { kind: 'value', file, name: cur.text, node: cur, init: cur, sources: [], localSources: [], nonCallable: true }
      : traceLocal(file, cur.text, ctx, seen);
  }
  if (ts.isPropertyAccessExpression(cur))
    return stepProperty(resolveExpr(file, cur.expression, ctx, seen, strict), cur.name.text, { file, node: cur, strict }, ctx, seen);
  if (ts.isElementAccessExpression(cur))
    return stepElement(resolveExpr(file, cur.expression, ctx, seen, strict), cur, { file, node: cur, strict }, ctx, seen);
  if (unwrapObjectLiteral(cur) || ts.isArrayLiteralExpression(cur))
    return { kind: 'value', file, name: '', node: cur, init: cur, sources: [], localSources: [], nonCallable: true };
  return strict ? { kind: 'unclear', file, node: cur, reason: `来源表达式无法静态解析：${cur.getText(getSource(file, ctx))}` } : null;
}

function traceLocalVar(file: string, localName: string, found: VarDecl, ctx: ParseCtx, seen: Set<string>): ResolvedExport {
  const selfLocal: SourceRef = { file, name: localName };
  if (!found.isConst) return { kind: 'unclear', file, node: found.hit.node, reason: `可变绑定无法静态确定：${localName}` };
  if (found.hit.unclear) return { kind: 'unclear', file, node: found.hit.node, reason: found.hit.unclear };
  const init = found.decl.initializer;
  if (found.hit.path.length) {
    if (!init) return { kind: 'unclear', file, node: found.hit.node, reason: `解构绑定缺少初始值：${localName}` };
    let cur = resolveExpr(file, init, ctx, seen, true);
    const opts: StepOpts = { file, node: found.hit.node, strict: true };
    for (const step of found.hit.path)
      cur = step.kind === 'prop' ? stepProperty(cur, step.key, opts, ctx, seen) : stepIndex(cur, step.index, opts, ctx, seen);
    return cur ? prependLocal(cur, selfLocal) : { kind: 'unclear', file, node: found.hit.node, reason: `解构绑定无法静态确定：${localName}` };
  }
  const unwrapped = init ? unwrapExpr(init) : null;
  if (unwrapped && isTraceableRef(unwrapped)) {
    const inner = resolveExpr(file, unwrapped, ctx, seen, false);
    if (inner) return prependLocal(inner, selfLocal);
  }
  return { kind: 'value', file, name: localName, node: found.decl, init, sources: [], localSources: [selfLocal] };
}

function traceLocal(file: string, localName: string, ctx: ParseCtx, seen = new Set<string>()): ResolvedExport | null {
  const key = 'local\0' + refKey(file, localName);
  if (seen.has(key)) return null;
  seen.add(key);
  const { named, namespaces } = importsIn(file, ctx);
  const nsImp = namespaces.get(localName);
  if (nsImp) return { kind: 'namespace', file, target: nsImp.target, spec: nsImp.spec, node: nsImp.node, sources: [], localSources: [] };
  const namedImp = named.get(localName);
  if (namedImp) return namedImp.target ? traceExport(namedImp.target, namedImp.name, ctx, seen) : { kind: 'unresolved', file, spec: namedImp.spec, node: namedImp.node };
  const found = findLocalValueDecl(file, localName, ctx);
  if (!found) return null;
  return found.kind === 'decl'
    ? { kind: 'value', file, name: localName, node: found.node, sources: [], localSources: [{ file, name: localName }] }
    : traceLocalVar(file, localName, found, ctx, seen);
}

export function traceExport(file: string, exportName: string, ctx: ParseCtx, seen = new Set<string>()): ResolvedExport | null {
  const key = 'export\0' + refKey(file, exportName);
  if (seen.has(key)) return null;
  seen.add(key);
  const origin = valueExportsOf(file, ctx).exports.get(exportName);
  if (!origin) return null;
  const selfRef: SourceRef = { file, name: exportName };
  if (origin.kind === 'namespace') return { kind: 'namespace', file, target: origin.target, spec: origin.spec, node: origin.node, sources: [selfRef], localSources: [] };
  if (origin.kind === 'unresolved') return { kind: 'unresolved', file, spec: origin.spec, node: origin.node };
  if (origin.kind === 'defaultDecl') return { kind: 'value', file, name: 'default', node: origin.node, sources: [selfRef], localSources: [] };
  if (origin.kind === 'defaultExpr') {
    const unwrapped = unwrapExpr(origin.expr);
    if (isTraceableRef(unwrapped)) {
      const inner = resolveExpr(file, unwrapped, ctx, seen, false);
      if (inner) return prependRef(inner, selfRef);
    }
    return { kind: 'value', file, name: 'default', node: origin.node, init: origin.expr, sources: [selfRef], localSources: [] };
  }
  const inner = origin.kind === 'reexport' ? traceExport(origin.target, origin.name, ctx, seen) : traceLocal(file, origin.localName, ctx, seen);
  return inner ? prependRef(inner, selfRef) : null;
}

function propInfoFromResolved(traced: ResolvedExport, propName: string, ctx: ParseCtx): ObjectPropInfo | null {
  const base = { file: traced.file, line: lineOf(traced.node, traced.file, ctx), node: traced.node, sources: [] as SourceRef[], localSources: [] as SourceRef[] };
  if (traced.kind === 'unclear') return { ...base, nonCallable: false, unclear: { file: traced.file, line: base.line, reason: traced.reason } };
  if (traced.kind === 'unresolved')
    return isRegisterMethodName(propName) ? { ...base, nonCallable: false, unclear: { file: traced.file, line: base.line, reason: `无法解析重导出模块 '${traced.spec}'` } } : null;
  if (traced.kind === 'namespace') return { ...base, nestedNs: traced, sources: traced.sources, localSources: traced.localSources, nonCallable: true };
  const nested = traced.init ? unwrapObjectLiteral(traced.init) : null;
  return {
    ...base, init: traced.init, nestedObj: nested ? { obj: nested, file: traced.file } : undefined,
    sources: traced.sources, localSources: traced.localSources, nonCallable: isDefinitelyNonCallableDecl(traced),
  };
}

function traceObjectProp(prop: ts.ObjectLiteralElementLike, propName: string, objFile: string, ctx: ParseCtx, seen: Set<string>): ObjectPropInfo {
  if (ts.isMethodDeclaration(prop) || ts.isGetAccessorDeclaration(prop))
    return { file: objFile, line: lineOf(prop, objFile, ctx), node: prop, sources: [], localSources: [], nonCallable: false };
  const val = ts.isPropertyAssignment(prop) ? unwrapExpr(prop.initializer) : ts.isShorthandPropertyAssignment(prop) ? prop.name : null;
  if (val && ts.isIdentifier(val) && NON_CALLABLE_IDENTS.has(val.text))
    return { file: objFile, line: lineOf(prop, objFile, ctx), node: prop, init: val, sources: [], localSources: [], nonCallable: true };
  if (val && isTraceableRef(val)) {
    const traced = resolveExpr(objFile, val, ctx, new Set(seen), false);
    const info = traced ? propInfoFromResolved(traced, propName, ctx) : null;
    if (info) return info;
  }
  const nested = val ? unwrapObjectLiteral(val) : null;
  return {
    file: objFile, line: lineOf(prop, objFile, ctx), node: prop, init: val ?? undefined,
    nestedObj: nested ? { obj: nested, file: objFile } : undefined,
    sources: [], localSources: [], nonCallable: val ? isDefinitelyNonCallableExpr(val) : false,
  };
}

function mergeObjInto(obj: ts.ObjectLiteralExpression, file: string, ctx: ParseCtx, state: CollectState) {
  const nested = collectObjectProps(obj, file, ctx, state.seen);
  for (const [k, v] of nested.props) state.props.set(k, v);
  state.unclear.push(...nested.unclear);
}

function spreadFromNamespace(target: string, ctx: ParseCtx, state: CollectState) {
  const nsExports = valueExportsOf(target, ctx);
  for (const s of nsExports.unresolvedStars)
    state.unclear.push({ file: s.file, line: lineOf(s.node, s.file, ctx), reason: `命名空间内存在无法解析的 export * from '${s.spec}'` });
  for (const name of nsExports.exports.keys()) {
    const def = traceExport(target, name, ctx, new Set(state.seen));
    const info = def ? propInfoFromResolved(def, name, ctx) : null;
    if (info) state.props.set(name, info);
  }
}

function applySpread(prop: ts.SpreadAssignment, file: string, ctx: ParseCtx, state: CollectState) {
  const expr = unwrapExpr(prop.expression);
  const inlineObj = unwrapObjectLiteral(expr);
  if (inlineObj) { mergeObjInto(inlineObj, file, ctx, state); return; }
  const source = getSource(file, ctx);
  const markUnclear = (reason: string) => state.unclear.push({ file, line: lineOf(prop, file, ctx), reason });
  if (!ts.isIdentifier(expr) && !isMemberAccess(expr)) {
    markUnclear(`无法静态解析动态对象展开：${prop.getText(source)}`);
    return;
  }
  const traced = resolveExpr(file, expr, ctx, new Set(state.seen), true);
  if (!traced || traced.kind === 'unresolved' || traced.kind === 'unclear') {
    const reason = !traced ? `对象展开来源无法静态解析：${expr.getText(source)}` : traced.kind === 'unclear' ? traced.reason : `对象展开来源模块无法解析：'${traced.spec}'`;
    markUnclear(reason);
    return;
  }
  if (traced.kind === 'namespace') {
    if (!traced.target) markUnclear(`命名空间展开指向未知模块：'${traced.spec}'`);
    else spreadFromNamespace(traced.target, ctx, state);
    return;
  }
  const spreadObj = traced.init ? unwrapObjectLiteral(traced.init) : null;
  if (!spreadObj) markUnclear(`对象展开来源不是静态对象字面量或命名空间：${expr.getText(source)}`);
  else mergeObjInto(spreadObj, traced.file, ctx, state);
}

function collectObjectProp(prop: ts.ObjectLiteralElementLike, file: string, ctx: ParseCtx, state: CollectState) {
  if (ts.isSpreadAssignment(prop)) { applySpread(prop, file, ctx, state); return; }
  if (ts.isComputedPropertyName(prop.name)) {
    const computed = evalStaticKey(file, prop.name.expression, ctx);
    if (computed === null) {
      const reason = `动态计算属性名无法静态确定：${prop.name.getText(getSource(file, ctx))}`;
      state.unclear.push({ file, line: lineOf(prop, file, ctx), reason });
      return;
    }
    if (!ts.isSetAccessorDeclaration(prop)) state.props.set(computed, traceObjectProp(prop, computed, file, ctx, state.seen));
    return;
  }
  const propName = propertyNameOf(prop);
  if (propName) state.props.set(propName, traceObjectProp(prop, propName, file, ctx, state.seen));
}

export function collectObjectProps(obj: ts.ObjectLiteralExpression, file: string, ctx: ParseCtx, seen = new Set<string>()) {
  const key = `obj\0${file}\0${obj.pos}`;
  const state: CollectState = { props: new Map(), unclear: [], seen: new Set([...seen, key]) };
  if (seen.has(key)) return state;
  for (const prop of obj.properties) collectObjectProp(prop, file, ctx, state);
  return state;
}
