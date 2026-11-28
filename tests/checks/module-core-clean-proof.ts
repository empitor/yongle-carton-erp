// 基础不放业务（module-core-clean.ts）取字段时，收窄（.pick/.omit、Pick/Omit 去掉字段）要的证明。
// 原则：证明不了就不收窄，字段当作还在，宁可多报。证明得了的只有这几种：
// - 名字确实指本文件顶层的那个声明：用 TypeScript 自己的绑定解析（只看这一个文件），同名的形参、函数里另起的变量不算；
// - .pick/.omit 的接收者是从 'zod' 导入的 z 造的对象结构（z.object 等，一路只经过不改顶层键的 ZodObject 方法），
//   z 在本文件只被调函数、写在类型里；
// - 掩码、对象结构、一路经过的常量都“没被碰过”：没导出、文件里没有 eval，除了改不了它的几种用法，
//   别的引用都写在收窄那次调用之后、和它一样在顶层顺序执行（Zod 4 的 .pick/.omit 当场读掩码）。
// Zod 自己被改（改原型、别的文件打补丁）不在这里证明。
import ts from 'typescript';

/** 括号、as、satisfies、! 只改类型不改值 */
const isValueWrapper = (n: ts.Node): n is ts.ParenthesizedExpression | ts.AsExpression | ts.SatisfiesExpression | ts.NonNullExpression =>
  ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n) || ts.isNonNullExpression(n);
export const unwrapValue = (e: ts.Expression): ts.Expression => (isValueWrapper(e) ? unwrapValue(e.expression) : e);
/** 按类型看：as 换了类型，就证明不了；括号、satisfies、! 不换 */
const unwrapTyped = (e: ts.Expression): ts.Expression | undefined =>
  ts.isAsExpression(e) || ts.isTypeAssertionExpression(e) ? undefined
    : ts.isParenthesizedExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) ? unwrapTyped(e.expression)
      : e;

const propKey = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) ? name.text : undefined;

/** 只这一个文件的编译：不读别的文件、不带内置库，Pick 这类全局名字解析不到 */
function singleFileChecker(source: ts.SourceFile): ts.TypeChecker {
  const host: ts.CompilerHost = {
    getSourceFile: (name) => (name === source.fileName ? source : undefined),
    getDefaultLibFileName: () => 'lib.d.ts',
    writeFile: () => undefined,
    getCurrentDirectory: () => '',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => name === source.fileName,
    readFile: () => undefined,
  };
  const options = { noLib: true, noResolve: true, types: [] };
  return ts.createProgram({ rootNames: [source.fileName], options, host }).getTypeChecker();
}

/** 名字解析：用到才建编译（只有要证明收窄的文件才建） */
function createBinding(source: ts.SourceFile) {
  let checker: ts.TypeChecker | undefined;
  let byText: Map<string, ts.Identifier[]> | undefined;
  const identifiers = () => {
    if (byText) return byText;
    const found = new Map<string, ts.Identifier[]>();
    const visit = (n: ts.Node) => {
      if (ts.isIdentifier(n)) found.set(n.text, [...(found.get(n.text) ?? []), n]);
      ts.forEachChild(n, visit);
    };
    visit(source);
    return (byText = found);
  };
  /** 名字在这处指的声明；全局的（Pick、没导入的名字）返回 undefined */
  const declOf = (id: ts.Identifier): ts.Declaration | undefined => {
    const c = (checker ??= singleFileChecker(source));
    const p = id.parent;
    if (ts.isShorthandPropertyAssignment(p) && p.name === id) return c.getShorthandAssignmentValueSymbol(p)?.declarations?.[0];
    if (ts.isExportSpecifier(p)) {
      const local = !p.parent.parent.moduleSpecifier && (p.propertyName ?? p.name) === id;
      return local ? c.getExportSpecifierLocalTargetSymbol(p)?.declarations?.[0] : undefined;
    }
    return c.getSymbolAtLocation(id)?.declarations?.[0];
  };
  /** 指同一个声明的全部引用（含声明名本身） */
  const refsOf = (decl: ts.Declaration, name: string) => (identifiers().get(name) ?? []).filter((id) => declOf(id) === decl);
  return { declOf, refsOf, hasEval: () => identifiers().has('eval') };
}

const stopAtFile = (test: (n: ts.Node) => boolean) => (n: ts.Node) => (ts.isSourceFile(n) ? 'quit' : test(n));
const deferred = (n: ts.Node) => ts.isFunctionLike(n) || ts.isClassLike(n);
/** 不在函数、类里：在顶层按书写顺序执行 */
const runsInOrder = (n: ts.Node) => !ts.findAncestor(n, stopAtFile(deferred));
/** 往外跳过只改类型的包层 */
const outermost = (n: ts.Node): ts.Node => (isValueWrapper(n.parent) ? outermost(n.parent) : n);
/** 写在类型里（typeof x、z.infer） */
function inType(id: ts.Identifier): boolean {
  let n: ts.Node = id;
  while (ts.isQualifiedName(n.parent)) n = n.parent;
  return ts.isTypeQueryNode(n.parent) || ts.isTypeReferenceNode(n.parent);
}
/** x.方法(…) 里的 x：调它的函数 */
const calledOn = (n: ts.Node, methods?: ReadonlySet<string>) =>
  ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n && ts.isCallExpression(n.parent.parent) &&
  n.parent.parent.expression === n.parent && (!methods || methods.has(n.parent.name.text));

const OBJECT_CTORS = new Set(['object', 'strictObject', 'looseObject']);
/** 结果还是 ZodObject、顶层键不变（pick、omit、extend 另算） */
const SAME_KEYS = new Set(['partial', 'required', 'strict', 'strip', 'passthrough', 'loose']);
/** 在 ZodObject 上调这几个只读它、给出新的对象结构，不改它（strict 这类和原来共用同一个结构对象，不算） */
const FRESH_SHAPE = new Set(['pick', 'omit', 'extend', 'partial', 'required']);
const MASK_METHODS = new Set(['pick', 'omit']);

/** 证明靠的东西：一路经过的顶层常量（和用到它的那处）、z 的导入 */
type Deps = { consts: { decl: ts.VariableDeclaration; use: ts.Identifier }[]; zods: ts.Identifier[] };
type Binding = ReturnType<typeof createBinding>;
type Decls = ReturnType<typeof declProof>;

/** 名字指的是哪种声明：本文件顶层的 const、从 'zod' 导入的 z */
function declProof(b: Binding) {
  /** 名字指本文件顶层的 const（名字是标识符、有初值） */
  const topConst = (id: ts.Identifier): ts.VariableDeclaration | undefined => {
    const d = b.declOf(id);
    if (!d || !ts.isVariableDeclaration(d) || !ts.isIdentifier(d.name) || !d.initializer) return undefined;
    const list = d.parent;
    const top = ts.isVariableDeclarationList(list) && !!(list.flags & ts.NodeFlags.Const) && ts.isVariableStatement(list.parent);
    return top && ts.isSourceFile(list.parent.parent) ? d : undefined;
  };
  /** 名字指从 'zod' 导入的 z（import { z }、import * as z）；value 为真时不认只导入类型的 */
  const zodImport = (id: ts.Identifier, value: boolean): ts.ImportSpecifier | ts.NamespaceImport | undefined => {
    const d = b.declOf(id);
    const spec = d && (ts.isImportSpecifier(d) ? ((d.propertyName ?? d.name).text === 'z' ? d : undefined) : ts.isNamespaceImport(d) ? d : undefined);
    if (!spec) return undefined;
    const clause = ts.isImportSpecifier(spec) ? spec.parent.parent : spec.parent;
    const from = clause.parent.moduleSpecifier;
    const typeOnly = clause.phaseModifier === ts.SyntaxKind.TypeKeyword || (ts.isImportSpecifier(spec) && spec.isTypeOnly);
    return ts.isStringLiteral(from) && from.text === 'zod' && !(value && typeOnly) ? spec : undefined;
  };
  /** 本文件里对 z 的引用只有调它的函数、写在类型里 */
  const zodUntouched = (id: ts.Identifier) => {
    const spec = zodImport(id, true);
    return !!spec && b.refsOf(spec, spec.name.text).every((ref) => ref === spec.name || inType(ref) || calledOn(ref));
  };
  return { topConst, zodImport, zodUntouched };
}

/** 是不是 Zod 的对象结构、顶层键都看得出：只看写法，不管有没有被碰过 */
function objectProof(h: Decls) {
  /** 一路经过的顶层常量：typed 时还要求没写类型 */
  const viaConst = (e: ts.Identifier, deps: Deps, typed: boolean, seen: ReadonlySet<ts.Node>) => {
    const d = h.topConst(e);
    if (!d?.initializer || seen.has(d) || (typed && d.type)) return undefined;
    deps.consts.push({ decl: d, use: e });
    return { init: d.initializer, seen: new Set([...seen, d]) };
  };
  /** 对象结构（z.object、extend 的参数）：对象字面量，键都是写死的，展开的也是这样的顶层常量 */
  const shapeDeps = (raw: ts.Expression, deps: Deps, typed: boolean, seen: ReadonlySet<ts.Node>): boolean => {
    const e = typed ? unwrapTyped(raw) : unwrapValue(raw);
    if (e && ts.isIdentifier(e)) {
      const next = viaConst(e, deps, typed, seen);
      return !!next && shapeDeps(next.init, deps, typed, next.seen);
    }
    return !!e && ts.isObjectLiteralExpression(e) && e.properties.every((p) =>
      ts.isPropertyAssignment(p) ? propKey(p.name) !== undefined
        : ts.isShorthandPropertyAssignment(p) || (ts.isSpreadAssignment(p) && shapeDeps(p.expression, deps, typed, seen)));
  };
  /** typed 时还要求 typeof 出来的类型就是初值的类型（没写类型、没有 as） */
  const objectDeps = (raw: ts.Expression, deps: Deps, typed: boolean, seen: ReadonlySet<ts.Node> = new Set()): boolean => {
    const e = typed ? unwrapTyped(raw) : unwrapValue(raw);
    if (!e) return false;
    if (ts.isIdentifier(e)) {
      const next = viaConst(e, deps, typed, seen);
      return !!next && objectDeps(next.init, deps, typed, next.seen);
    }
    if (!ts.isCallExpression(e) || !ts.isPropertyAccessExpression(e.expression)) return false;
    const { name, expression: recv } = e.expression;
    const [arg] = e.arguments;
    if (OBJECT_CTORS.has(name.text)) {
      if (!ts.isIdentifier(recv) || !h.zodImport(recv, true)) return false;
      deps.zods.push(recv);
      return !arg || shapeDeps(arg, deps, typed, seen);
    }
    if (!objectDeps(recv, deps, typed, seen)) return false;
    if (name.text === 'extend') return !!arg && shapeDeps(arg, deps, typed, seen);
    return MASK_METHODS.has(name.text) || SAME_KEYS.has(name.text);
  };
  return objectDeps;
}

/** 有没有被碰过：对象在收窄的那次调用读它之前，可能被改过吗 */
function touchProof(b: Binding, h: Decls, objectDeps: ReturnType<typeof objectProof>) {
  const provenCalls = new Map<ts.CallExpression, boolean>();
  /** 这处引用改不了它指的对象：展开进对象、写在类型里、当证明得了的 .pick/.omit 的掩码、在证明得了的对象结构上调 FRESH_SHAPE */
  const readOnlyRef = (ref: ts.Identifier): boolean => {
    const n = outermost(ref);
    const p = n.parent;
    if (ts.isSpreadAssignment(p) || inType(ref)) return true;
    if (ts.isCallExpression(p) && p.arguments[0] === n && ts.isPropertyAccessExpression(p.expression) && MASK_METHODS.has(p.expression.name.text))
      return provenReceiver(p);
    return calledOn(n, FRESH_SHAPE) && objectDeps(ref, { consts: [], zods: [] }, false);
  };
  /** 对象在 at 读它之前没被碰过：没导出、没有 eval，别的引用改不了它，或者在 at 之后才按顺序执行；use 是证明里用到它的那处 */
  const untouched = (decl: ts.VariableDeclaration, use: ts.Identifier, at: ts.Node): boolean => {
    if (!ts.isIdentifier(decl.name) || b.hasEval() || hasExport(decl.parent.parent)) return false;
    // 收窄的那次调用只出现在顶层常量的初值、导出语句和它们里面的函数里：不在函数里的只执行一次，比写在它后面的先执行
    const after = runsInOrder(at) ? at.getEnd() : Infinity;
    const exportsIt = (ref: ts.Node) => ts.isExportSpecifier(outermost(ref).parent) || ts.isExportAssignment(outermost(ref).parent);
    return b.refsOf(decl, decl.name.text).every((ref) =>
      ref === decl.name || ref === use || readOnlyRef(ref) || (!exportsIt(ref) && runsInOrder(ref) && ref.getStart() >= after));
  };
  /** call 是在证明得了的 Zod 对象结构上调的方法，接收者到这次调用为止没被碰过；正在证明的当作证明不了（防循环） */
  function provenReceiver(call: ts.CallExpression): boolean {
    const known = provenCalls.get(call);
    if (known !== undefined) return known;
    provenCalls.set(call, false);
    const deps: Deps = { consts: [], zods: [] };
    const ok = ts.isPropertyAccessExpression(call.expression) && objectDeps(call.expression.expression, deps, false) &&
      deps.zods.every(h.zodUntouched) && deps.consts.every(({ decl, use }) => untouched(decl, use, call));
    provenCalls.set(call, ok);
    return ok;
  }
  return { untouched, provenReceiver };
}

/** 读掩码 */
function maskProof(h: Decls, untouched: ReturnType<typeof touchProof>['untouched']) {
  /** 能证明的布尔值：字面量 true / false，或顶层 const 直接绑的这两个；证明不了是 undefined */
  const provenFlag = (raw: ts.Expression): boolean | undefined => {
    const direct = unwrapValue(raw);
    const d = ts.isIdentifier(direct) ? h.topConst(direct) : undefined;
    const value = d?.initializer ? unwrapValue(d.initializer) : direct;
    if (value.kind === ts.SyntaxKind.TrueKeyword) return true;
    return value.kind === ts.SyntaxKind.FalseKeyword ? false : undefined;
  };
  /** 一项写的键和值（简写的值就是同名的名字）；不是这两种写法的返回 undefined */
  const entry = (p: ts.ObjectLiteralElementLike): [string, boolean | undefined] | undefined => {
    if (ts.isShorthandPropertyAssignment(p)) return [p.name.text, provenFlag(p.name)];
    const key = ts.isPropertyAssignment(p) ? propKey(p.name) : undefined;
    return key !== undefined && ts.isPropertyAssignment(p) ? [key, provenFlag(p.initializer)] : undefined;
  };
  /**
   * 每个键最后一次赋的值（展开进来的也算赋一次，证明不了真假的记 undefined）；看不出整个对象返回 undefined。
   * 给了 at 时掩码里用到的顶层常量要到 at 为止没被碰过，不然也是 undefined。
   */
  const readMask = (raw: ts.Expression, at?: ts.Node, seen: ReadonlySet<ts.Node> = new Set()): Map<string, boolean | undefined> | undefined => {
    const e = unwrapValue(raw);
    if (ts.isIdentifier(e)) {
      const d = h.topConst(e);
      if (!d?.initializer || seen.has(d) || (at && !untouched(d, e, at))) return undefined;
      return readMask(d.initializer, at, new Set([...seen, d]));
    }
    if (!ts.isObjectLiteralExpression(e)) return undefined;
    const flags = new Map<string, boolean | undefined>();
    for (const p of e.properties) {
      const sub = ts.isSpreadAssignment(p) ? readMask(p.expression, at, seen) : undefined;
      const own = entry(p);
      if (!own && !sub) return undefined;
      for (const [k, on] of own ? [own] : (sub ?? [])) flags.set(k, on);
    }
    return flags;
  };
  return readMask;
}

/** 一份源码里收窄要的证明 */
export function prover(source: ts.SourceFile) {
  const b = createBinding(source);
  const h = declProof(b);
  const objectDeps = objectProof(h);
  const { untouched, provenReceiver } = touchProof(b, h, objectDeps);
  const readMask = maskProof(h, untouched);
  return {
    readMask,
    /** TypeScript 单文件词法绑定：返回标识符指向的真实声明节点（含局部与顶层） */
    declOf: b.declOf,
    /** .pick/.omit 这次调用能按掩码收窄：接收者证明得了，掩码到这次调用为止没被碰过 */
    maskAt: (call: ts.CallExpression, mask: ts.Expression) => (provenReceiver(call) ? readMask(mask, call) : undefined),
    /** typeof x 的类型就是 Zod 对象结构、顶层键看得出（z.infer<typeof x> 这类按键收窄要这个） */
    typedObject: (id: ts.Identifier) => objectDeps(id, { consts: [], zods: [] }, true),
    /** 名字解析不到本文件的任何声明（内置的 Pick、Omit 这类） */
    isGlobal: (id: ts.Identifier) => b.declOf(id) === undefined,
    /** z.infer 里的 z 是从 'zod' 导入的（只导入类型也行） */
    isZodNamespace: (id: ts.Identifier) => !!h.zodImport(id, false),
    /** 类型名字指本文件顶层的类型别名 */
    topTypeAlias: (id: ts.Identifier) => {
      const d = b.declOf(id);
      return d && ts.isTypeAliasDeclaration(d) && ts.isSourceFile(d.parent) ? d : undefined;
    },
  };
}

const hasExport = (n: ts.Node) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
