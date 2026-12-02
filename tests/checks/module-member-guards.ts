// 守住有连带校验的写入口。按真实声明查，受限函数只允许在登记位置直接调用，
// 因此不能先把函数或整个模块取出来，再从别处间接调用。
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
  guards: Map<ts.Declaration, MemberGuard>;
  resolve: (file: string, spec: string) => string | null;
};

function guardedProgram(files: readonly string[], read: (file: string) => string, rules: readonly MemberGuard[]) {
  const known = new Set(files);
  const resolve = (file: string, spec: string) => resolveIn(known, file, spec);
  const watched = new Set(rules.flatMap((rule) => rule.reexportFrom ? [rule.definedIn, rule.reexportFrom] : [rule.definedIn]));
  const sources = new Map<string, ts.SourceFile>();
  for (const file of files) {
    const text = read(file);
    const direct = ts.preProcessFile(text, true, true).importedFiles.some(({ fileName }) => {
      const target = resolve(file, fileName);
      return target !== null && watched.has(target);
    });
    // 只绑定定义、合法转出口及直接引用者。非法转出口在第一次转发处就会报错。
    // 动态加载路径可能写成常量表达式，交给绑定后的 AST 确认目标。
    if (watched.has(file) || direct || /\b(?:import|require)\s*(?:\(|\/[/*])/.test(text)) {
      const options = { languageVersion: ts.ScriptTarget.Latest, jsDocParsingMode: ts.JSDocParsingMode.ParseNone };
      sources.set(file, ts.createSourceFile(file, text, options, true, scriptKind(file)));
    }
  }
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

function guardOf(symbol: ts.Symbol | undefined, scan: Scan) {
  const declaration = resolveAlias(symbol, scan)?.valueDeclaration;
  return declaration && scan.guards.get(declaration);
}

function exportsOf(symbol: ts.Symbol | undefined, scan: Scan) {
  const target = resolveAlias(symbol, scan);
  return target?.declarations?.some(ts.isSourceFile) ? scan.checker.getExportsOfModule(target) : [];
}

function guardedExports(symbol: ts.Symbol | undefined, scan: Scan) {
  const guarded = new Map<string, MemberGuard>();
  for (const item of exportsOf(symbol, scan)) {
    const guard = guardOf(item, scan);
    if (guard) guarded.set(item.name, guard);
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

function enclosingCaller(call: ts.CallExpression) {
  for (let node: ts.Node = call.parent; !ts.isSourceFile(node); node = node.parent) {
    if (ts.isFunctionDeclaration(node) && ts.isSourceFile(node.parent)) return node.name?.text;
    if (ts.isMethodDeclaration(node) && ts.isClassDeclaration(node.parent) && ts.isIdentifier(node.name) && node.parent.name)
      return node.parent.name.text + '.' + node.name.text;
    if (ts.isArrowFunction(node) && ts.isCallExpression(node.parent) &&
        ts.isIdentifier(node.parent.expression) && node.parent.expression.text === 'inSavepoint' &&
        node.parent.arguments.includes(node)) continue;
    if (ts.isFunctionLike(node)) return undefined;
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

function checkGuardedValue(node: ts.Expression, guard: MemberGuard, scan: Scan, report: Report) {
  if (guard.member) checkNamespace(node, new Map([[guard.member, guard]]), scan, report, true);
  else if (!allowedCall(node, guard)) report(node, guard);
}

function checkNamespace(
  node: ts.Expression, guarded: ReadonlyMap<string, MemberGuard>, scan: Scan, report: Report, member = false,
) {
  if (!guarded.size) return;
  const expr = outerExpression(node);
  const parent = expr.parent;
  const opaque = (at: ts.Node) => new Set(guarded.values()).forEach((guard) => report(at, guard));
  const check = (access: ts.Expression, guard: MemberGuard | undefined) => {
    if (!guard) return;
    if (!member) checkGuardedValue(access, guard, scan, report);
    else if (!allowedCall(access, guard)) report(access, guard);
  };
  if (ts.isPropertyAccessExpression(parent) && parent.expression === expr) {
    const guard = guarded.get(parent.name.text);
    check(parent, guard);
  } else if (ts.isElementAccessExpression(parent) && parent.expression === expr) {
    const key = staticString(parent.argumentExpression, scan);
    if (key === undefined) return opaque(parent);
    const guard = guarded.get(key);
    check(parent, guard);
  } else if (ts.isVariableDeclaration(parent) && parent.initializer === expr && ts.isObjectBindingPattern(parent.name)) {
    for (const binding of parent.name.elements) {
      const key = bindingKey(binding, scan);
      if (binding.dotDotDotToken || key == null) {
        opaque(binding);
        continue;
      }
      const guard = guarded.get(key);
      if (guard) report(binding, guard);
    }
  } else {
    opaque(node);
  }
}

function checkExport(node: ts.ExportDeclaration, scan: Scan, report: Report) {
  const module = node.moduleSpecifier ? moduleAt(node.moduleSpecifier, scan) : undefined;
  const clause = node.exportClause;
  if (!clause || ts.isNamespaceExport(clause)) {
    for (const guard of new Set(guardedExports(module, scan).values())) report(node, guard);
    return;
  }
  const exports = exportsOf(module, scan);
  for (const spec of clause.elements) {
    const original = (spec.propertyName ?? spec.name).text;
    const symbol = node.moduleSpecifier ? exports.find((item) => item.name === original)
      : scan.checker.getExportSpecifierLocalTargetSymbol(spec);
    for (const guard of new Set(guardedExports(symbol, scan).values())) report(spec, guard);
    const guard = guardOf(symbol, scan);
    if (!guard) continue;
    const definition = resolveAlias(symbol, scan)?.valueDeclaration;
    const fromDefinition = module?.declarations?.some((decl) => definition?.getSourceFile() === decl);
    if (guard.reexportFrom !== node.getSourceFile().fileName || spec.name.text !== guard.name || !fromDefinition)
      report(spec, guard);
  }
}

function checkImport(node: ts.ImportDeclaration, scan: Scan, report: Report) {
  const clause = node.importClause;
  if (!clause) return;
  const bindings = clause.namedBindings;
  const names = bindings && ts.isNamedImports(bindings)
    ? bindings.elements.map(({ name, isTypeOnly }) => ({ name, isTypeOnly })) : [];
  if (clause.name) names.push({ name: clause.name, isTypeOnly: false });
  for (const { name, isTypeOnly } of names) {
    const guard = guardOf(scan.checker.getSymbolAtLocation(name), scan);
    if (guard?.member && (isTypeOnly || clause.phaseModifier === ts.SyntaxKind.TypeKeyword)) continue;
    if (guard && !guard.callers.some(({ file }) => file === node.getSourceFile().fileName)) report(name, guard);
  }
}

function checkImportEquals(node: ts.ImportEqualsDeclaration, scan: Scan, report: Report) {
  const symbol = scan.checker.getSymbolAtLocation(node.name);
  const guard = guardOf(symbol, scan);
  if (guard) report(node, guard);
  if (node.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.ExportKeyword)) {
    for (const item of new Set(guardedExports(symbol, scan).values())) report(node, item);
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
  const guard = guardOf(symbol, scan);
  const onlyType = inTypeQuery(node);
  if (guard && (!guard.member || !onlyType)) checkGuardedValue(node, guard, scan, report);
  const exported = guardedExports(symbol, scan);
  if (onlyType) for (const [name, entry] of exported) if (entry.member) exported.delete(name);
  checkNamespace(node, exported, scan, report);
}

function checkDynamicImport(call: ts.CallExpression, scan: Scan, report: Report) {
  const callee = call.expression;
  const dynamicImport = callee.kind === ts.SyntaxKind.ImportKeyword;
  const require = ts.isIdentifier(callee) && callee.text === 'require' &&
    !scan.checker.getSymbolAtLocation(callee)?.valueDeclaration;
  if ((!dynamicImport && !require) || !call.arguments.length) return;
  const guarded = guardedExports(moduleAt(call.arguments[0], scan), scan);
  const parent = outerExpression(call).parent;
  if (dynamicImport && ts.isAwaitExpression(parent)) checkNamespace(parent, guarded, scan, report);
  else checkNamespace(call, guarded, scan, report);
}

function scanFile(source: ts.SourceFile, scan: Scan) {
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
    if (ts.isIdentifier(node)) checkIdentifier(node, scan, report);
    if (ts.isCallExpression(node)) checkDynamicImport(node, scan, report);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return violations;
}

export function memberViolations(files: readonly string[], read: (file: string) => string, rules: readonly MemberGuard[]) {
  const { program, resolve } = guardedProgram(files, read, rules);
  const checker = program.getTypeChecker();
  const guards = new Map<ts.Declaration, MemberGuard>();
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
    if (declaration) guards.set(declaration, rule);
    else missing.push(`${rule.definedIn} 缺少受限声明 ${rule.name}，核对窄引用守卫登记`);
  }
  return [...missing, ...program.getSourceFiles().flatMap((source) => scanFile(source, { program, checker, guards, resolve }))];
}
