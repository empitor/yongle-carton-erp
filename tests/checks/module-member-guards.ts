// 守住有连带校验的写入口。按真实声明查，受限函数只允许在登记位置直接调用，
// 因此不能先把函数或整个模块取出来，再从别处间接调用。
// 插座值（导出的对象常量）按成员登记，一个值可以登记几条：引用不拦（别的成员哪里都能用），
// 每一处用法都查——登记的成员只许登记文件直接调；整个值转存、交出去、解构登记的成员、下标看不出是哪个成员都报。
// 底层函数交给插座时，调用位置写“值名.成员名”（callers 的 functions），钉在那一个成员上，同一文件里别的值、别的函数调都报。
// 动态引入 await 或接 .then(回调) 时按模块对象查；别的接法看不出取了什么，全报。
import { extname } from 'node:path';
import ts from 'typescript';
import { resolveIn, staticPropText, unwrapExpr } from './module-registries-calls.js';
import { scriptKind } from './module-refs.js';

export type MemberGuard = {
  name: string;
  member?: string;
  definedIn: string;
  callers: readonly { file: string; functions?: readonly string[] }[];
  reexportFrom?: string;
  how: string;
};

type Scan = {
  program: ts.Program;
  checker: ts.TypeChecker;
  /** 一个声明上登记的守卫：函数一条（没有 member）；插座值每个受限成员一条 */
  guards: Map<ts.Declaration, readonly MemberGuard[]>;
  resolve: (file: string, spec: string) => string | null;
  rules: readonly MemberGuard[];
};
/** 名字 → 它身上的守卫（模块的出口名，或插座值的成员名） */
type Guarded = ReadonlyMap<string, readonly MemberGuard[]>;
const flat = (guarded: Guarded) => new Set([...guarded.values()].flat());

/**
 * 先筛用的路径：每种引号各切一遍，切出的每一段都可能是一个字符串的内容。没写反斜杠的字符串里不会有自己那种引号，
 * 它的内容一定是其中一段，所以 . 开头的段是真路径的超集（注释、正则、别的字符串里的引号只会多切出段，不会让真路径漏掉）。
 * 写了反斜杠的路径切不准：段以 . 开头又含反斜杠，或以“反斜杠 + 能转出点或续行的字符”开头，算 escaped，整份交给语法树。
 * 文字里有 \u 的也整份交给语法树：名字写成转义（\u0072equire）时，下面按文字找动态加载的正则认不出
 */
function pathLikeSegments(text: string) {
  const paths = new Set<string>();
  let escaped = text.includes('\\u');
  for (const quote of ["'", '"', '`']) {
    const parts = text.split(quote);
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      if (part.startsWith('.')) {
        if (part.includes('\\')) escaped = true;
        else if (!/[\r\n]/.test(part)) paths.add(part);
      } else if (/^\\[xu.0-7\r\n\u2028\u2029]/.test(part)) escaped = true;
    }
  }
  return { paths, escaped };
}

/** 动态加载的写法：import 关键字或名叫 require 的调用 */
const isLoad = (node: ts.CallExpression) =>
  node.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(node.expression) && node.expression.text === 'require');

/**
 * 语法树上的引用路径：import、export … from（含 export * as）、import x = require()、
 * 字面量的 import()、require()、类型里的 import()、declare module；computed 是路径算出来的动态加载（交给绑定后的 AST 确认目标）
 */
function moduleSpecs(source: ts.SourceFile) {
  const specs: string[] = [];
  let loads = false;
  let computed = false;
  const literal = (node: ts.Node | undefined) => {
    if (!node || !ts.isStringLiteralLike(node)) return false;
    specs.push(node.text);
    return true;
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) literal(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) literal(node.moduleReference.expression);
    else if (ts.isModuleDeclaration(node)) literal(node.name);
    else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) literal(node.argument.literal);
    else if (ts.isCallExpression(node) && isLoad(node)) {
      loads = true;
      if (!literal(node.arguments[0])) computed = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return { specs, loads, computed };
}

/** 没交给语法树的文件（文字里没有转义）按文字找动态加载：括号里不是单个字面量、夹注释的都当算出来的 */
const COMPUTED_LOAD = /\b(?:import|require)\s*\(\s*(?!['"][^'"`\\\r\n]*['"]\s*\))|\b(?:import|require)\s*\/[/*]/;

function guardedProgram(files: readonly string[], read: (file: string) => string, rules: readonly MemberGuard[]) {
  const known = new Set(files);
  const resolve = (file: string, spec: string) => resolveIn(known, file, spec);
  const watched = new Set(rules.flatMap((rule) => rule.reexportFrom ? [rule.definedIn, rule.reexportFrom] : [rule.definedIn]));
  const hits = (file: string, specs: Iterable<string>, into: ReadonlySet<string>) => {
    for (const spec of specs) {
      const target = resolve(file, spec);
      if (target !== null && into.has(target)) return true;
    }
    return false;
  };
  // 只绑定定义、合法转出口及直接引用者。非法转出口在第一次转发处就会报错。
  // 引用路径一定是 . 开头的字面量：先按文字挑出可能指到登记文件的（pathLikeSegments，逐个解析太慢），
  // 再用语法树取真路径定准；动态加载路径写成常量表达式的，交给绑定后的 AST 确认目标
  const bound = new Set(watched);
  const loaders: { file: string; paths: Iterable<string> }[] = [];
  const texts = new Map(files.map((file) => [file, read(file)]));
  const parsed = new Map<string, ts.SourceFile>();
  const parse = (file: string) => {
    const options = { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone };
    const source = parsed.get(file) ?? ts.createSourceFile(file, texts.get(file) ?? '', options, true, scriptKind(file));
    parsed.set(file, source);
    return source;
  };
  for (const [file, text] of texts) {
    const { paths, escaped } = pathLikeSegments(text);
    if (escaped || hits(file, paths, watched)) {
      const { specs, loads, computed } = moduleSpecs(parse(file));
      if (computed || hits(file, specs, watched)) bound.add(file);
      else if (loads) loaders.push({ file, paths: specs });
    } else if (COMPUTED_LOAD.test(text)) bound.add(file);
    else if (/\b(?:import|require)\s*\(/.test(text)) loaders.push({ file, paths });
  }
  // 动态加载写成字面量的：引到（静态、动态都算）已绑定的文件才可能碰到受限声明，绑进来以后别的文件可能经它引到，绑到不再变多为止
  for (let grew = true; grew; ) {
    grew = false;
    for (const loader of loaders)
      if (!bound.has(loader.file) && hits(loader.file, loader.paths, bound)) grew = !!bound.add(loader.file);
  }
  const sources = new Map(files.filter((f) => bound.has(f)).map((file) => [file, parse(file)]));
  const host: ts.CompilerHost = {
    getSourceFile: (file, options) => {
      const source = sources.get(file);
      if (source && typeof options !== 'number') options.setExternalModuleIndicator?.(source);
      return source;
    },
    fileExists: (file) => sources.has(file),
    readFile: (file) => sources.get(file)?.text,
    writeFile: () => undefined,
    getDefaultLibFileName: () => 'lib.d.ts',
    getCurrentDirectory: () => '',
    getCanonicalFileName: (file) => file,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    resolveModuleNameLiterals: (specs, from) => specs.map((spec) => {
      const target = resolve(from, spec.text);
      return { resolvedModule: target && sources.has(target)
        ? { resolvedFileName: target, extension: extname(target) } : undefined };
    }),
  };
  const options = { noLib: true, noResolve: true, allowJs: true, moduleDetection: ts.ModuleDetectionKind.Force };
  return { program: ts.createProgram([...sources.keys()], options, host), resolve };
}

function resolveAlias(symbol: ts.Symbol | undefined, scan: Scan) {
  return symbol && (symbol.flags & ts.SymbolFlags.Alias) ? scan.checker.getAliasedSymbol(symbol) : symbol;
}

function guardsOf(symbol: ts.Symbol | undefined, scan: Scan): readonly MemberGuard[] {
  const declaration = resolveAlias(symbol, scan)?.valueDeclaration;
  return (declaration && scan.guards.get(declaration)) || [];
}

function exportsOf(symbol: ts.Symbol | undefined, scan: Scan) {
  const target = resolveAlias(symbol, scan);
  return target?.declarations?.some(ts.isSourceFile) ? scan.checker.getExportsOfModule(target) : [];
}

function guardedExports(symbol: ts.Symbol | undefined, scan: Scan) {
  const guarded = new Map<string, readonly MemberGuard[]>();
  for (const item of exportsOf(symbol, scan)) {
    const guards = guardsOf(item, scan);
    if (guards.length) guarded.set(item.name, guards);
  }
  return guarded;
}

function moduleAt(specifier: ts.Expression, scan: Scan) {
  const file = specifier.getSourceFile();
  const spec = staticString(specifier, scan);
  const target = spec === undefined ? null : scan.resolve(file.fileName, spec);
  const source = target ? scan.program.getSourceFile(target) : undefined;
  return source && scan.checker.getSymbolAtLocation(source);
}

function staticString(expr: ts.Expression, scan: Scan, seen = new Set<ts.Symbol>()): string | undefined {
  const node = unwrapExpr(expr);
  if (ts.isStringLiteralLike(node) || ts.isNumericLiteral(node)) return node.text;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = staticString(node.left, scan, seen);
    const right = staticString(node.right, scan, seen);
    return left === undefined || right === undefined ? undefined : left + right;
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      const value = staticString(span.expression, scan, seen);
      if (value === undefined) return;
      text += value + span.literal.text;
    }
    return text;
  }
  if (!ts.isIdentifier(node)) return;
  const symbol = resolveAlias(scan.checker.getSymbolAtLocation(node), scan);
  const decl = symbol?.valueDeclaration;
  if (!symbol || seen.has(symbol) || !decl || !ts.isVariableDeclaration(decl) || !decl.initializer) return;
  if (!(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return;
  return staticString(decl.initializer, scan, new Set([...seen, symbol]));
}

function outerExpression(node: ts.Expression) {
  let expr = node;
  while (ts.isExpression(expr.parent) && unwrapExpr(expr.parent) === node) expr = expr.parent;
  return expr;
}

/**
 * 插座成员：文件顶层 const 的对象字面量里一个成员的函数（箭头函数、函数表达式或方法写法），叫“值名.成员名”；
 * 嵌在里层对象、函数里的局部对象都不算
 */
function socketMemberOf(fn: ts.Node) {
  const prop = ts.isMethodDeclaration(fn) ? fn
    : (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) && ts.isPropertyAssignment(fn.parent) && fn.parent.initializer === fn
      ? fn.parent : undefined;
  if (!prop || !ts.isObjectLiteralExpression(prop.parent)) return;
  const decl = outerExpression(prop.parent).parent;
  if (!ts.isVariableDeclaration(decl) || !decl.initializer || unwrapExpr(decl.initializer) !== prop.parent) return;
  if (!ts.isIdentifier(decl.name) || !(ts.getCombinedNodeFlags(decl) & ts.NodeFlags.Const)) return;
  if (!ts.isVariableStatement(decl.parent.parent) || !ts.isSourceFile(decl.parent.parent.parent)) return;
  const member = staticPropText(prop.name);
  return member === null ? undefined : decl.name.text + '.' + member;
}

function enclosingCaller(call: ts.CallExpression) {
  for (let node: ts.Node = call.parent; !ts.isSourceFile(node); node = node.parent) {
    if (ts.isFunctionDeclaration(node) && ts.isSourceFile(node.parent)) return node.name?.text;
    if (ts.isMethodDeclaration(node) && ts.isClassDeclaration(node.parent) && ts.isIdentifier(node.name) && node.parent.name)
      return node.parent.name.text + '.' + node.name.text;
    if (ts.isArrowFunction(node) && ts.isCallExpression(node.parent) &&
        ts.isIdentifier(node.parent.expression) && node.parent.expression.text === 'inSavepoint' &&
        node.parent.arguments.includes(node)) continue;
    if (ts.isFunctionLike(node)) return socketMemberOf(node);
  }
}

function allowedCall(node: ts.Expression, guard: MemberGuard) {
  const expr = outerExpression(node);
  const call = expr.parent;
  if (!ts.isCallExpression(call) || call.expression !== expr) return false;
  const caller = guard.callers.find(({ file }) => file === node.getSourceFile().fileName);
  if (!caller || !caller.functions) return !!caller;
  const name = enclosingCaller(call);
  return name !== undefined && caller.functions.includes(name);
}

function bindingKey(binding: ts.BindingElement, scan: Scan) {
  const name = binding.propertyName;
  if (name && ts.isComputedPropertyName(name)) return staticString(name.expression, scan);
  if (name) return staticPropText(name);
  return ts.isIdentifier(binding.name) ? binding.name.text : undefined;
}

type Report = (node: ts.Node, guard: MemberGuard) => void;

/** 用到一个登记了守卫的值：函数查这一处是不是登记位置的直接调用；插座值按成员查后面接的是什么 */
function checkGuardedValue(node: ts.Expression, guards: readonly MemberGuard[], scan: Scan, report: Report) {
  const members = new Map<string, MemberGuard[]>();
  for (const guard of guards) {
    if (guard.member) members.set(guard.member, [...(members.get(guard.member) ?? []), guard]);
    else if (!allowedCall(node, guard)) report(node, guard);
  }
  checkNamespace(node, members, scan, report, true);
}

/**
 * node 是一个带名字的东西（模块对象，或 member 为 true 时的插座值），guarded 是它哪些名字受限：
 * 点名字、静态下标按名字查，解构到受限名字报；看不出取了哪个名字的用法（转存、交出去、动态下标、解构剩余）把全部守卫都报
 */
function checkNamespace(node: ts.Expression, guarded: Guarded, scan: Scan, report: Report, member = false) {
  if (!guarded.size) return;
  const expr = outerExpression(node);
  const parent = expr.parent;
  const opaque = (at: ts.Node) => flat(guarded).forEach((guard) => report(at, guard));
  const check = (access: ts.Expression, guards: readonly MemberGuard[] | undefined) => {
    if (!guards) return;
    if (!member) checkGuardedValue(access, guards, scan, report);
    else for (const guard of guards) if (!allowedCall(access, guard)) report(access, guard);
  };
  if (ts.isPropertyAccessExpression(parent) && parent.expression === expr) {
    check(parent, guarded.get(parent.name.text));
  } else if (ts.isElementAccessExpression(parent) && parent.expression === expr) {
    const key = staticString(parent.argumentExpression, scan);
    if (key === undefined) return opaque(parent);
    check(parent, guarded.get(key));
  } else if (ts.isVariableDeclaration(parent) && parent.initializer === expr && ts.isObjectBindingPattern(parent.name)) {
    checkBindings(parent.name, guarded, scan, report);
  } else {
    opaque(node);
  }
}

/** 解构：解到受限名字的报；剩余写法、看不出键名的把全部守卫都报 */
function checkBindings(pattern: ts.ObjectBindingPattern, guarded: Guarded, scan: Scan, report: Report) {
  for (const binding of pattern.elements) {
    const key = bindingKey(binding, scan);
    const guards = binding.dotDotDotToken || key == null ? flat(guarded) : guarded.get(key) ?? [];
    for (const guard of guards) report(binding, guard);
  }
}

/**
 * import(…) 后面接 .then(回调)：回调的第一个参数就是模块对象，按名字查它在回调里的每一处用法（参数解构照解构查）；
 * 别的接法（.catch、.finally、回调另外传进来、数组解构）看不出取了什么，全报
 */
function checkLoaded(access: ts.PropertyAccessExpression, guarded: Guarded, scan: Scan, report: Report) {
  if (!guarded.size) return;
  const call = access.parent;
  const callback = access.name.text === 'then' && ts.isCallExpression(call) && call.expression === access && call.arguments[0]
    ? unwrapExpr(call.arguments[0]) : undefined;
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) {
    for (const guard of flat(guarded)) report(access, guard);
    return;
  }
  const param = callback.parameters[0]?.name;
  if (!param) return;
  if (ts.isObjectBindingPattern(param)) return checkBindings(param, guarded, scan, report);
  if (!ts.isIdentifier(param)) {
    for (const guard of flat(guarded)) report(param, guard);
    return;
  }
  const module = scan.checker.getSymbolAtLocation(param);
  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node) && node !== param) {
      const symbol = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
        ? scan.checker.getShorthandAssignmentValueSymbol(node.parent) : scan.checker.getSymbolAtLocation(node);
      if (symbol && symbol === module) checkNamespace(node, guarded, scan, report);
    }
    ts.forEachChild(node, visit);
  };
  visit(callback.body);
}

function checkExport(node: ts.ExportDeclaration, scan: Scan, report: Report) {
  const module = node.moduleSpecifier ? moduleAt(node.moduleSpecifier, scan) : undefined;
  const clause = node.exportClause;
  if (!clause || ts.isNamespaceExport(clause)) {
    for (const guard of flat(guardedExports(module, scan))) report(node, guard);
    return;
  }
  const exports = exportsOf(module, scan);
  for (const spec of clause.elements) {
    const original = (spec.propertyName ?? spec.name).text;
    const symbol = node.moduleSpecifier ? exports.find((item) => item.name === original)
      : scan.checker.getExportSpecifierLocalTargetSymbol(spec);
    for (const guard of flat(guardedExports(symbol, scan))) report(spec, guard);
    const definition = resolveAlias(symbol, scan)?.valueDeclaration;
    const fromDefinition = module?.declarations?.some((decl) => definition?.getSourceFile() === decl);
    for (const guard of guardsOf(symbol, scan)) {
      if (guard.reexportFrom !== node.getSourceFile().fileName || spec.name.text !== guard.name || !fromDefinition)
        report(spec, guard);
    }
  }
}

/** 受限函数只许登记调用的文件引用；插座值的引用不拦，用法在 checkIdentifier 按成员查 */
function checkImport(node: ts.ImportDeclaration, scan: Scan, report: Report) {
  const clause = node.importClause;
  if (!clause) return;
  const bindings = clause.namedBindings;
  const names = bindings && ts.isNamedImports(bindings) ? bindings.elements.map(({ name }) => name) : [];
  if (clause.name) names.push(clause.name);
  for (const name of names) {
    for (const guard of guardsOf(scan.checker.getSymbolAtLocation(name), scan)) {
      if (!guard.member && !guard.callers.some(({ file }) => file === node.getSourceFile().fileName)) report(name, guard);
    }
  }
}

function checkImportEquals(node: ts.ImportEqualsDeclaration, scan: Scan, report: Report) {
  const symbol = scan.checker.getSymbolAtLocation(node.name);
  for (const guard of guardsOf(symbol, scan)) report(node, guard);
  if (node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)) {
    for (const guard of flat(guardedExports(symbol, scan))) report(node, guard);
  }
}

function inTypeQuery(node: ts.Identifier) {
  let parent = node.parent;
  while (ts.isQualifiedName(parent)) parent = parent.parent;
  return ts.isTypeQueryNode(parent);
}

function checkIdentifier(node: ts.Identifier, scan: Scan, report: Report) {
  const parent = node.parent;
  if ((ts.isFunctionDeclaration(parent) || ts.isVariableDeclaration(parent) || ts.isPropertyAccessExpression(parent)) && parent.name === node) return;
  const symbol = ts.isShorthandPropertyAssignment(parent) ? scan.checker.getShorthandAssignmentValueSymbol(parent)
    : scan.checker.getSymbolAtLocation(node);
  // 只取类型（typeof 插座值.成员）不算用插座的成员；受限函数连类型也不许别处取
  const onlyType = inTypeQuery(node);
  const valueGuards = (guards: readonly MemberGuard[]) => (onlyType ? guards.filter((guard) => !guard.member) : guards);
  const guards = valueGuards(guardsOf(symbol, scan));
  if (guards.length) checkGuardedValue(node, guards, scan, report);
  const exported = new Map<string, readonly MemberGuard[]>();
  for (const [name, entry] of guardedExports(symbol, scan)) {
    const kept = valueGuards(entry);
    if (kept.length) exported.set(name, kept);
  }
  checkNamespace(node, exported, scan, report);
}

function checkDynamicImport(call: ts.CallExpression, scan: Scan, report: Report) {
  const callee = call.expression;
  const dynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
  const require = ts.isIdentifier(callee) && callee.text === 'require' &&
    !scan.checker.getSymbolAtLocation(callee)?.valueDeclaration;
  if ((!dynamicImport && !require) || !call.arguments.length) return;
  const guarded = guardedExports(moduleAt(call.arguments[0], scan), scan);
  const outer = outerExpression(call);
  const parent = outer.parent;
  if (dynamicImport && ts.isAwaitExpression(parent)) checkNamespace(parent, guarded, scan, report);
  else if (dynamicImport && ts.isPropertyAccessExpression(parent) && parent.expression === outer) checkLoaded(parent, guarded, scan, report);
  else checkNamespace(call, guarded, scan, report);
}

/**
 * 文件里可能指到受限声明、出口模块的名字：引进来的绑定（含 import x = require()）和登记的名字（定义文件里的本地引用）。
 * 别的名字是本地声明的，落不到受限声明上，不用问 TypeChecker（问一次要做名字解析，逐个问是这条检查最慢的一步）
 */
function boundNames(source: ts.SourceFile, rules: readonly MemberGuard[]) {
  const names = new Set(rules.map((rule) => rule.name));
  for (const node of source.statements) {
    if (ts.isImportEqualsDeclaration(node)) names.add(node.name.text);
    const clause = ts.isImportDeclaration(node) ? node.importClause : undefined;
    if (clause?.name) names.add(clause.name.text);
    const bindings = clause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) names.add(bindings.name.text);
    if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) names.add(e.name.text);
  }
  return names;
}

function scanFile(source: ts.SourceFile, scan: Scan) {
  const names = boundNames(source, scan.rules);
  const violations: string[] = [];
  const report: Report = (node, guard) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
    const name = guard.member ? guard.name + '.' + guard.member : guard.name;
    violations.push(`${source.fileName}:${line + 1} 的 ${name}：${guard.how}`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node)) return checkImport(node, scan, report);
    if (ts.isExportDeclaration(node)) return checkExport(node, scan, report);
    if (ts.isImportEqualsDeclaration(node)) return checkImportEquals(node, scan, report);
    if (ts.isIdentifier(node) && names.has(node.text)) checkIdentifier(node, scan, report);
    if (ts.isCallExpression(node)) checkDynamicImport(node, scan, report);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function memberViolations(files: readonly string[], read: (file: string) => string, rules: readonly MemberGuard[]) {
  const { program, resolve } = guardedProgram(files, read, rules);
  const checker = program.getTypeChecker();
  const guards = new Map<ts.Declaration, readonly MemberGuard[]>();
  const missing: string[] = [];
  for (const rule of rules) {
    const statements: readonly ts.Statement[] = program.getSourceFile(rule.definedIn)?.statements ?? [];
    const declaration = rule.member
      ? statements.filter(ts.isVariableStatement).flatMap((s) => [...s.declarationList.declarations])
        .find((node) => {
          if (!ts.isIdentifier(node.name) || node.name.text !== rule.name || !node.initializer) return false;
          const object = unwrapExpr(node.initializer);
          return ts.isObjectLiteralExpression(object) && object.properties.some((prop) =>
            prop.name && staticPropText(prop.name) === rule.member);
        })
      : statements.filter(ts.isFunctionDeclaration).find((node) => node.name?.text === rule.name);
    if (declaration) guards.set(declaration, [...(guards.get(declaration) ?? []), rule]);
    else missing.push(`${rule.definedIn} 缺少受限声明 ${rule.name}，核对窄引用守卫登记`);
  }
  return [...missing, ...program.getSourceFiles().flatMap((source) => scanFile(source, { program, checker, guards, resolve, rules }))];
}
