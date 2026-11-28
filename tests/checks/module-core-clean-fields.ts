// 基础不放业务（module-core-clean.ts）的取字段部分：从一份源码里导出的 type、interface、zod 对象结构（含本地别名、
// 嵌套、数组、pick/omit、export default）取出全部字段名；字段名算不算别的模块的东西由调用方判。
// 收窄（.pick/.omit、Pick/Omit 去掉字段）只在证明得了时做，证明在 module-core-clean-proof.ts。字段挂在哪个顶层键下
// 证明不了的（数组元素、映射类型的值、算出来的键、看不懂的泛型参数…）top 记空，哪种收窄都不去掉它。
import ts from 'typescript';
import {
  buildKeyStore,
  descriptorEnumerable,
  descriptorValueExprs,
  evalMappedNameKeys,
  extrasForDecl,
  isObjectReturnCall,
  looseNameKeys,
  mentionsTypeParam,
  resolvedPropNames,
  staticStrings,
  varExprsBefore,
  type FieldRef,
  type KeyStore,
  type Proof,
} from './module-core-clean-keys.js';
import { prover, unwrapValue } from './module-core-clean-proof.js';

export type { FieldRef };
const ZOD_OBJECT_METHODS = new Set(['object', 'strictObject', 'looseObject', 'extend']);
const ZOD_WRAP_METHODS = new Set([
  'array', 'optional', 'nullable', 'nullish', 'default', 'prefault', 'catch', 'readonly',
  'refine', 'superRefine', 'transform', 'preprocess', 'pipe', 'describe', 'meta', 'brand',
  'partial', 'required', 'deepPartial', 'passthrough', 'strict', 'strip', 'catchall',
  'merge', 'and', 'or', 'union', 'discriminatedUnion', 'intersection', 'tuple', 'record', 'lazy', 'check', 'overwrite',
]);
const ZOD_INFER = new Set(['infer', 'input', 'output']);
/** 认得的内置工具类型：Pick/Omit 按键收窄，Readonly/Partial/Required 键不变，Record 的键算字段 */
const BUILTIN_TYPES = new Set(['Pick', 'Omit', 'Readonly', 'Partial', 'Required', 'Record']);

type TypeDecl = ts.TypeAliasDeclaration | ts.InterfaceDeclaration;
/** 按名字找本文件顶层的声明（只用来取字段，宁可多取；收窄要的“确实指它”另由证明部分判） */
type Symbols = {
  types: Map<string, TypeDecl[]>;
  vars: Map<string, ts.Expression>;
  /** 顶层变量写着的类型（typeof x 的类型就是它） */
  annotated: Map<string, ts.TypeNode>;
  keys: KeyStore;
  funcs: Set<string>;
  zods: Set<string>;
};

function collectSymbols(source: ts.SourceFile, p: Proof): Symbols {
  const types = new Map<string, TypeDecl[]>();
  const vars = new Map<string, ts.Expression>();
  const annotated = new Map<string, ts.TypeNode>();
  const funcs = new Set<string>();
  const zods = new Set(['z']);
  for (const stmt of source.statements) {
    // 同名接口会合并：几处写的都算
    if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) types.set(stmt.name.text, [...(types.get(stmt.name.text) ?? []), stmt]);
    else if (ts.isFunctionDeclaration(stmt) && stmt.name) funcs.add(stmt.name.text);
    else if (ts.isVariableStatement(stmt))
      for (const d of stmt.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) vars.set(d.name.text, d.initializer);
        if (ts.isIdentifier(d.name) && d.type) annotated.set(d.name.text, d.type);
      }
    else if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier) && stmt.moduleSpecifier.text === 'zod')
      for (const name of importedNames(stmt)) zods.add(name);
  }
  return { types, vars, annotated, keys: buildKeyStore(source, p), funcs, zods };
}
const importedNames = (stmt: ts.ImportDeclaration): string[] => {
  const clause = stmt.importClause;
  const bindings = clause?.namedBindings;
  const named = bindings && ts.isNamedImports(bindings) ? bindings.elements.map((e) => e.name.text) : [];
  return [...(clause?.name ? [clause.name.text] : []), ...(bindings && ts.isNamespaceImport(bindings) ? [bindings.name.text] : []), ...named];
};

/** 条件、??、||、&& 两边，逗号的最后一项：值可能是其中哪一个 */
function branches(e: ts.Expression): ts.Expression[] | undefined {
  if (ts.isConditionalExpression(e)) return [e.whenTrue, e.whenFalse];
  if (!ts.isBinaryExpression(e)) return undefined;
  const op = e.operatorToken.kind;
  if (op === ts.SyntaxKind.CommaToken) return [e.right];
  const either = op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.AmpersandAmpersandToken;
  return either ? [e.left, e.right] : undefined;
}

function isZodExpr(raw: ts.Expression, s: Symbols, seen = new Set<string>()): boolean {
  const e = unwrapValue(raw);
  const options = branches(e);
  if (options) return options.some((o) => isZodExpr(o, s, new Set(seen)));
  if (ts.isIdentifier(e)) {
    if (s.zods.has(e.text)) return true;
    if (seen.has(e.text)) return false;
    seen.add(e.text);
    const init = s.vars.get(e.text);
    return init ? isZodExpr(init, s, seen) : false;
  }
  if (ts.isPropertyAccessExpression(e)) return isZodExpr(e.expression, s, seen);
  if (!ts.isCallExpression(e)) return false;
  if (isZodExpr(e.expression, s, seen)) return true;
  const fn = ts.isIdentifier(e.expression) && (s.funcs.has(e.expression.text) || s.vars.has(e.expression.text));
  return fn && e.arguments.some((a) => isZodExpr(a, s, new Set(seen)));
}

/** 挂在顶层键 top 下（top 为空就是挂在哪证明不了） */
const under = (refs: FieldRef[], top: string | undefined): FieldRef[] => refs.map((r) => ({ ...r, top }));
const blur = (refs: FieldRef[]) => under(refs, undefined);
/** 函数体里 return 的值（不进里面的函数） */
function returnedValues(body: ts.Block): ts.Expression[] {
  const out: ts.Expression[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isReturnStatement(n) && n.expression) out.push(n.expression);
    else if (!ts.isFunctionLike(n)) ts.forEachChild(n, visit);
  };
  ts.forEachChild(body, visit);
  return out;
}
/** 最近一层的类型写法（看不懂的写法里出现的类型都算） */
function innerTypes(n: ts.Node): ts.TypeNode[] {
  const out: ts.TypeNode[] = [];
  // forEachChild 遇到回调返回真值就停：这里不返回值
  const visit = (c: ts.Node): void => {
    if (ts.isTypeNode(c)) out.push(c);
    else ts.forEachChild(c, visit);
  };
  ts.forEachChild(n, visit);
  return out;
}

/** Pick<T, K> / Omit<T, K> 的键：字符串字面量、联合、本文件顶层不带类型参数的别名（证明得了确实指它）；展不开返回 undefined */
function typeLiteralKeys(n: ts.TypeNode, p: Proof, seen: ReadonlySet<string> = new Set()): Set<string> | undefined {
  if (ts.isParenthesizedTypeNode(n)) return typeLiteralKeys(n.type, p, seen);
  if (ts.isLiteralTypeNode(n) && ts.isStringLiteral(n.literal)) return new Set([n.literal.text]);
  if (ts.isTypeReferenceNode(n)) {
    if (!ts.isIdentifier(n.typeName) || seen.has(n.typeName.text)) return undefined;
    const alias = p.topTypeAlias(n.typeName);
    return alias && !alias.typeParameters ? typeLiteralKeys(alias.type, p, new Set([...seen, n.typeName.text])) : undefined;
  }
  if (!ts.isUnionTypeNode(n)) return undefined;
  const keys = new Set<string>();
  for (const t of n.types) {
    const sub = typeLiteralKeys(t, p, seen);
    if (!sub) return undefined;
    for (const k of sub) keys.add(k);
  }
  return keys;
}

/** 按顶层键收窄：omit 去掉挂在这些键下的，pick 只留挂在这些键下的；挂在哪证明不了的两边都留；keys 为空不收窄 */
function narrow(out: FieldRef[], method: 'pick' | 'omit', keys: Set<string> | undefined, decl: string): FieldRef[] {
  if (!keys) return out;
  if (method === 'omit') return out.filter((r) => r.top === undefined || !keys.has(r.top));
  const kept = out.filter((r) => r.top === undefined || keys.has(r.top));
  for (const k of keys) if (!kept.some((r) => r.top === k && r.field === k)) kept.push({ decl, field: k, top: k });
  return kept;
}

/** 当前引用链上已经顺着走过的本地声明 */
type Chain = ReadonlySet<string>;

/** 顺着一个本地声明往下取：链上已经有它（递归回到自己）就停；兄弟位置各走各的链，互不挡 */
const follow = (chain: Chain, key: string, walk: (inner: Chain) => FieldRef[]): FieldRef[] =>
  chain.has(key) ? [] : walk(new Set([...chain, key]));

/** .pick/.omit：接收者和掩码都证明得了才收窄；不然字段全留，pick 掩码里写着的键（没证明是 false 的）也算字段 */
function applyPickOmit(
  p: Proof,
  req: { call: ts.CallExpression; method: 'pick' | 'omit'; out: FieldRef[]; mask: ts.Expression; decl: string },
): FieldRef[] {
  const { call, method, out, mask, decl } = req;
  const proven = p.maskAt(call, mask);
  if (proven) return narrow(out, method, new Set([...proven].filter(([, on]) => on ?? method === 'pick').map(([k]) => k)), decl);
  const written = method === 'pick' ? [...(p.readMask(mask) ?? [])].filter(([, on]) => on !== false) : [];
  return [...out, ...written.map(([k]): FieldRef => ({ decl, field: k, top: k }))];
}

type ShapeSite = { use?: ts.Node; bind?: ts.Node };

function shapeSourcesOf(s: Symbols, p: Proof, e: ts.Identifier, bindAt: ts.Node) {
  const targetDecl = p.declOf(e);
  const timed = targetDecl ? varExprsBefore(s.keys, targetDecl, bindAt) : [];
  const fallback = !targetDecl ? s.vars.get(e.text) : undefined;
  return { targetDecl, timed, fallback };
}

/** 从描述符对象中收集可枚举属性的键名与嵌套值（明确不可枚举或新建省略 enumerable 的属性不进入 Zod 对象结构） */
function descriptorEntryRefs(
  keys: string[],
  descExpr: ts.Expression,
  ctx: {
    decl: string;
    at: ts.Node | undefined;
    keys: KeyStore;
    knownKeys?: ReadonlySet<string>;
    readVal: (e: ts.Expression) => FieldRef[];
  },
): FieldRef[] {
  const en = descriptorEnumerable(descExpr, ctx.keys, ctx.at);
  if (en === 'false') return [];
  const vals = () => descriptorValueExprs(descExpr).flatMap(ctx.readVal);
  if (en === 'omitted') return ctx.knownKeys && keys.some((k) => ctx.knownKeys?.has(k)) ? vals() : [];
  return [...keys.map((field) => ({ decl: ctx.decl, field })), ...vals()];
}

/** 从 Object.defineProperties 的描述符映射表中收集可枚举属性 */
function descriptorsMapRefs(
  raw: ts.Expression,
  ctx: {
    decl: string;
    at: ts.Node | undefined;
    keys: KeyStore;
    knownKeys?: ReadonlySet<string>;
    readVal: (e: ts.Expression) => FieldRef[];
    fallbackShape: (e: ts.Expression) => FieldRef[];
  },
): FieldRef[] {
  const e = unwrapValue(raw);
  if (!ts.isObjectLiteralExpression(e)) return ctx.fallbackShape(e);
  return e.properties.flatMap((m): FieldRef[] => {
    if (ts.isSpreadAssignment(m)) return descriptorsMapRefs(m.expression, ctx);
    const { keys } = resolvedPropNames(m.name, ctx.keys, m.name);
    if (ts.isPropertyAssignment(m)) return descriptorEntryRefs(keys, m.initializer, ctx);
    return keys.map((field) => ({ decl: ctx.decl, field }));
  });
}

type MemberWalk = {
  keys: KeyStore;
  fromShape: (e: ts.Expression, decl: string, chain: Chain, at?: ShapeSite) => FieldRef[];
  fromZod: (e: ts.Expression, decl: string, chain: Chain) => FieldRef[];
};

function shapeMemberRefs(w: MemberWalk, m: ts.ObjectLiteralElementLike, decl: string, chain: Chain): FieldRef[] {
  if (ts.isSpreadAssignment(m)) return w.fromShape(m.expression, decl, chain, { use: m, bind: m });
  const { keys, computed } = resolvedPropNames(m.name, w.keys, m.name);
  const top = !computed && keys.length === 1 ? keys[0] : undefined;
  if (ts.isPropertyAssignment(m) || ts.isShorthandPropertyAssignment(m)) {
    const value = ts.isPropertyAssignment(m) ? m.initializer : m.name;
    return [...keys.map((field) => ({ decl, field, top })), ...under(w.fromZod(value, decl, chain), top)];
  }
  if (ts.isGetAccessorDeclaration(m) || ts.isMethodDeclaration(m)) {
    const returned = m.body ? blur(returnedValues(m.body).flatMap((r) => w.fromZod(r, decl, chain))) : [];
    return [...keys.map((field) => ({ decl, field })), ...returned];
  }
  return ts.isSetAccessorDeclaration(m) ? keys.map((field) => ({ decl, field })) : [];
}

/** 从 zod 对象/嵌套/别名表达式收集字段 */
function zodFieldWalker(s: Symbols, p: Proof) {
  const descCtx = (decl: string, chain: Chain, at: ts.Node | undefined, knownKeys?: ReadonlySet<string>) => ({
    decl,
    at,
    keys: s.keys,
    knownKeys,
    readVal: (v: ts.Expression) => fromZod(v, decl, chain),
    fallbackShape: (v: ts.Expression) => fromShape(v, decl, chain, { use: at, bind: at }),
  });
  const fromExtras = (targetDecl: ts.Declaration | undefined, name: string, chain: Chain, at?: ShapeSite): FieldRef[] =>
    targetDecl
      ? blur(extrasForDecl(s.keys, targetDecl, at?.use, at?.bind).flatMap((extra): FieldRef[] => {
          if (extra.kind === 'spread') return fromShape(extra.expr, name, chain, { use: extra.node, bind: extra.node });
          if (extra.kind === 'descriptors') return descriptorsMapRefs(extra.expr, descCtx(name, chain, extra.node));
          if (extra.kind === 'defineProp')
            return descriptorEntryRefs(staticStrings(extra.keyExpr, s.keys, extra.keyExpr), extra.descExpr, descCtx(name, chain, extra.node));
          const keys = extra.name ? [extra.name] : extra.keyExpr ? staticStrings(extra.keyExpr, s.keys, extra.keyExpr) : [];
          const val = extra.value ? [...fromZod(extra.value, name, chain), ...fromShape(extra.value, name, chain, at)] : [];
          return [...keys.map((field) => ({ decl: name, field })), ...val];
        }))
      : [];
  const fromObjectReturnCall = (e: ts.CallExpression, method: string, decl: string, chain: Chain, at?: ShapeSite): FieldRef[] => {
    const targetRefs = fromShape(e.arguments[0], decl, chain, { use: at?.use ?? e, bind: at?.bind ?? e });
    const knownKeys = new Set(targetRefs.map((r) => r.top ?? r.field));
    if (method === 'assign') return blur([...targetRefs, ...e.arguments.slice(1).flatMap((a) => fromShape(a, decl, chain, { use: e, bind: e }))]);
    if (method === 'defineProperties' && e.arguments[1]) return blur([...targetRefs, ...descriptorsMapRefs(e.arguments[1], descCtx(decl, chain, e, knownKeys))]);
    if (method === 'defineProperty' && e.arguments.length >= 3)
      return blur([...targetRefs, ...descriptorEntryRefs(staticStrings(e.arguments[1], s.keys, e.arguments[1]), e.arguments[2], descCtx(decl, chain, e, knownKeys))]);
    return targetRefs;
  };
  const fromShape = (raw: ts.Expression, decl: string, chain: Chain, at?: ShapeSite): FieldRef[] => {
    const e = unwrapValue(raw);
    const options = branches(e);
    if (options) return options.flatMap((o) => fromShape(o, decl, chain, at));
    const objMethod = ts.isCallExpression(e) ? isObjectReturnCall(e, p) : undefined;
    if (objMethod && ts.isCallExpression(e)) return fromObjectReturnCall(e, objMethod, decl, chain, at);
    if (ts.isIdentifier(e)) {
      const useAt = at?.use ?? e;
      const bindAt = at?.bind ?? useAt;
      const { targetDecl, timed, fallback } = shapeSourcesOf(s, p, e, bindAt);
      if (!timed.length && !fallback && !targetDecl) return [];
      const key = targetDecl ? `shape:${targetDecl.pos}` : 'shape:' + e.text;
      return follow(chain, key, (inner) => [
        ...timed.flatMap((v) => fromShape(v.expr, e.text, inner, { use: useAt, bind: v.expr })),
        ...(timed.length === 0 && fallback ? fromShape(fallback, e.text, inner, { use: useAt, bind: fallback }) : []),
        ...fromExtras(targetDecl, e.text, inner, { use: useAt, bind: at?.bind }),
      ]);
    }
    return ts.isObjectLiteralExpression(e) ? e.properties.flatMap((m) => shapeMemberRefs({ keys: s.keys, fromShape, fromZod }, m, decl, chain)) : [];
  };
  const fromCall = (e: ts.CallExpression, decl: string, chain: Chain): FieldRef[] => {
    if (!ts.isPropertyAccessExpression(e.expression))
      return ts.isIdentifier(e.expression) ? blur(e.arguments.flatMap((a) => fromZod(a, decl, chain))) : [];
    const m = e.expression.name.text;
    const out = fromZod(e.expression.expression, decl, chain);
    const [arg] = e.arguments;
    if ((m === 'pick' || m === 'omit') && arg) return applyPickOmit(p, { call: e, method: m, out, mask: arg, decl });
    if (ZOD_OBJECT_METHODS.has(m) && arg) return [...out, ...fromShape(arg, decl, chain)];
    if (ZOD_WRAP_METHODS.has(m)) return [...out, ...blur(e.arguments.flatMap((a) => fromZod(a, decl, chain)))];
    return out;
  };
  const fromZod = (raw: ts.Expression, decl: string, chain: Chain): FieldRef[] => {
    const e = unwrapValue(raw);
    const options = branches(e);
    if (options) return options.flatMap((o) => fromZod(o, decl, chain));
    if (ts.isIdentifier(e)) {
      const init = s.vars.get(e.text);
      return init ? follow(chain, 'var:' + e.text, (inner) => fromZod(init, e.text, inner)) : [];
    }
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap((el) => fromZod(el, decl, chain));
    if (ts.isArrowFunction(e) || ts.isFunctionExpression(e))
      return ts.isBlock(e.body) ? returnedValues(e.body).flatMap((r) => fromZod(r, decl, chain)) : fromZod(e.body, decl, chain);
    return ts.isCallExpression(e) ? fromCall(e, decl, chain) : [];
  };
  return { fromZod, fromShape };
}

/** 一份源码里取字段的两个入口：具名导出按本地声明名取，默认导出按表达式取 */
export function fieldExtractor(source: ts.SourceFile) {
  const p = prover(source);
  const s = collectSymbols(source, p);
  const { fromZod, fromShape } = zodFieldWalker(s, p);
  // 值的字段：as 写的类型、zod 结构、对象字面量；写的是本地名字就顺着常量的值看，类型、接口按声明取
  const fromValue = (expr: ts.Expression, decl: string, chain: Chain): FieldRef[] => {
    const out: FieldRef[] = [];
    let cur = expr;
    while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur) || ts.isNonNullExpression(cur)) {
      if (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) out.push(...types.fromType(cur.type, decl, new Set()));
      cur = cur.expression;
    }
    if (isZodExpr(cur, s)) out.push(...fromZod(cur, decl, new Set()));
    else if (ts.isObjectLiteralExpression(cur)) out.push(...fromShape(cur, decl, new Set()));
    else if (ts.isIdentifier(cur)) {
      const init = s.vars.get(cur.text);
      out.push(...(init ? follow(chain, cur.text, (inner) => fromValue(init, cur.text, inner)) : fromNamed(cur.text)));
    }
    return out;
  };
  const types = typeFieldWalker(s, p, fromValue);
  const fromNamed = (localName: string): FieldRef[] => {
    const decls = s.types.get(localName);
    if (decls) return types.fromTypeDecls(decls, new Set(['type:' + localName]));
    const init = s.vars.get(localName);
    return init && isZodExpr(init, s) ? fromZod(init, localName, new Set(['var:' + localName])) : [];
  };
  return { fromNamed, fromExpr: (expr: ts.Expression) => fromValue(expr, 'default', new Set()) };
}

/** 从 type / interface（含本地别名、继承、Pick/Omit、typeof zod）收集字段 */
function typeFieldWalker(s: Symbols, p: Proof, fromValue: (expr: ts.Expression, decl: string, chain: Chain) => FieldRef[]) {
  const fromMembers = (members: ts.NodeArray<ts.TypeElement>, decl: string, chain: Chain): FieldRef[] =>
    members.flatMap((m): FieldRef[] => {
      // 属性、方法、访问器的名字是字段；里面出现的类型（属性的类型、方法的参数和返回值）挂在这个名字下，
      // 没有名字的（索引签名、调用签名）和算出来的名字挂在哪证明不了（但静态可算出的计算键名本身仍算字段）
      const { keys, computed } = m.name ? resolvedPropNames(m.name, s.keys, m) : { keys: [], computed: true };
      const top = !computed && keys.length === 1 ? keys[0] : undefined;
      return [...keys.map((field) => ({ decl, field, top })), ...under(innerTypes(m).flatMap((t) => fromType(t, decl, chain)), top)];
    });
  // 同名接口合并的几处都算；类型参数的约束和默认值也算（挂在哪证明不了）
  const fromTypeDecls = (decls: TypeDecl[], chain: Chain): FieldRef[] =>
    decls.flatMap((d) => {
      const params = blur((d.typeParameters ?? []).flatMap((tp) => innerTypes(tp).flatMap((t) => fromType(t, d.name.text, chain))));
      if (ts.isTypeAliasDeclaration(d)) return [...params, ...fromType(d.type, d.name.text, chain)];
      const base = (d.heritageClauses ?? []).flatMap((hc) => hc.types.flatMap((t) => fromRef(t.expression, t.typeArguments, d.name.text, chain)));
      return [...params, ...base, ...fromMembers(d.members, d.name.text, chain)];
    });
  // z.infer / z.input / z.output<typeof x>：z 从 'zod' 导入、x 证明得了是对象结构时顶层键算数
  const zodInfer = (name: ts.Node, first: ts.TypeNode | undefined, chain: Chain): FieldRef[] | undefined => {
    const [left, right] = ts.isQualifiedName(name) ? [name.left, name.right] : ts.isPropertyAccessExpression(name) ? [name.expression, name.name] : [];
    if (!left || !right || !ts.isIdentifier(left) || !ZOD_INFER.has(right.text) || !p.isZodNamespace(left)) return undefined;
    return first && ts.isTypeQueryNode(first) ? fromTypeQuery(first, chain, true) : undefined;
  };
  // 内置的（名字解析不到本文件的声明）：Pick/Omit 按键收窄，Readonly/Partial/Required 键不变，Record 的键算字段；别的返回 undefined
  const fromBuiltin = (id: ts.Identifier, args: readonly ts.TypeNode[], decl: string, chain: Chain): FieldRef[] | undefined => {
    if (!BUILTIN_TYPES.has(id.text) || !p.isGlobal(id)) return undefined;
    const [first, second] = args;
    if ((id.text === 'Pick' || id.text === 'Omit') && args.length === 2)
      return narrow(fromType(first, decl, chain), id.text === 'Pick' ? 'pick' : 'omit', typeLiteralKeys(second, p), decl);
    if (id.text !== 'Record' && args.length === 1) return fromType(first, decl, chain);
    return id.text === 'Record' && args.length === 2 ? [...keyFields(first, decl, chain), ...blur(fromType(second, decl, chain))] : undefined;
  };
  // 类型引用和接口的 extends 走同一套：内置的照上面，z.infer 这类照上面；本地声明顺着展开；
  // 别的泛型（本地的、导入的）参数里的类型也算，但挂在哪个键下证明不了
  const fromRef = (name: ts.Node, args: ts.NodeArray<ts.TypeNode> | undefined, decl: string, chain: Chain): FieldRef[] => {
    const id = ts.isIdentifier(name) ? name : undefined;
    const known = (id && fromBuiltin(id, args ?? [], decl, chain)) ?? zodInfer(name, args?.[0], chain);
    if (known) return known;
    const targets = id ? s.types.get(id.text) : undefined;
    const own = targets && id ? follow(chain, 'type:' + id.text, (inner) => fromTypeDecls(targets, inner)) : [];
    return [...own, ...blur((args ?? []).flatMap((ta) => fromType(ta, decl, chain)))];
  };
  // typeof x（x 是 zod 结构）：顺着 x 的值取，x 写了类型的类型里的也算；顶层键只在 z.infer 这类里、x 证明得了是对象结构时算数
  const fromTypeQuery = (n: ts.TypeQueryNode, chain: Chain, inferred: boolean): FieldRef[] => {
    if (!ts.isIdentifier(n.exprName)) return [];
    const id = n.exprName;
    const init = s.vars.get(id.text);
    if (!init || !isZodExpr(init, s)) return [];
    const written = s.annotated.get(id.text);
    const fields = follow(chain, 'var:' + id.text, (inner) => [
      ...fromValue(init, id.text, inner),
      ...(written ? blur(fromType(written, id.text, inner)) : []),
    ]);
    return inferred && p.typedObject(id) ? fields : blur(fields);
  };
  // 键的类型给出的字段：写死的键名（含本地别名）；keyof X 是 X 的键（X 的字段都算，挂在哪证明不了）
  const keyFields = (n: ts.TypeNode, decl: string, chain: Chain): FieldRef[] => {
    const keys = typeLiteralKeys(n, p);
    if (keys) return [...keys].map((k): FieldRef => ({ decl, field: k, top: k }));
    return ts.isTypeOperatorNode(n) && n.operator === ts.SyntaxKind.KeyOfKeyword ? blur(fromType(n.type, decl, chain)) : [];
  };
  // 映射类型 { [K in 键]: 值 } 和键重命名 { [K in 键 as 新键]: 值 }：能精确求值就按精确结果，否则保守提取
  const fromMapped = (n: ts.MappedTypeNode, decl: string, chain: Chain): FieldRef[] => {
    const baseKeys = n.typeParameter.constraint ? keyFields(n.typeParameter.constraint, decl, chain) : [];
    const evaluated = evalMappedNameKeys(n, p);
    const exact = !evaluated && n.nameType ? keyFields(n.nameType, decl, chain) : [];
    const keys = !n.nameType
      ? baseKeys
      : evaluated
        ? [...evaluated].map((k): FieldRef => ({ decl, field: k, top: k }))
        : exact.length
          ? exact
          : [...looseNameKeys(n.nameType, decl), ...blur(fromType(n.nameType, decl, chain)), ...(mentionsTypeParam(n.nameType, n.typeParameter.name.text) ? blur(baseKeys) : [])];
    return [...keys, ...blur(n.type ? fromType(n.type, decl, chain) : [])];
  };
  const fromType = (n: ts.TypeNode, decl: string, chain: Chain): FieldRef[] => {
    if (ts.isTypeLiteralNode(n)) return fromMembers(n.members, decl, chain);
    if (ts.isIntersectionTypeNode(n) || ts.isUnionTypeNode(n)) return n.types.flatMap((t) => fromType(t, decl, chain));
    if (ts.isParenthesizedTypeNode(n)) return fromType(n.type, decl, chain);
    if (ts.isTypeOperatorNode(n) && n.operator === ts.SyntaxKind.ReadonlyKeyword && !ts.isArrayTypeNode(n.type) && !ts.isTupleTypeNode(n.type))
      return fromType(n.type, decl, chain);
    if (ts.isTypeReferenceNode(n)) return fromRef(n.typeName, n.typeArguments, decl, chain);
    if (ts.isTypeQueryNode(n)) return fromTypeQuery(n, chain, false);
    if (ts.isMappedTypeNode(n)) return fromMapped(n, decl, chain);
    // keyof 给的是键名的联合，不是带字段的结构
    if (ts.isTypeOperatorNode(n) && n.operator === ts.SyntaxKind.KeyOfKeyword) return [];
    // 其余写法（数组、元组、下标、条件类型、函数类型…）：里面出现的类型都算，挂在哪个顶层键下证明不了
    return blur(innerTypes(n).flatMap((t) => fromType(t, decl, chain)));
  };
  return { fromTypeDecls, fromType };
}
