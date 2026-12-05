// deletion-rules-loading 的取数：从网页入口 src/main.tsx 起，顺着“加载一份文件当场会跑的代码”和“一个名字用到的名字”往下走
// （跨文件按 import 找到对方导出的那个名字；对象字面量打包的件按属性分开算，用 a.b 只算 b），
// 看能不能走到读删除归档业务规则的 deletionBusiness。包在 loadWithDeletionRules(() => import(…)) 里的按需加载剪断不走。
// 只细看“按引用关系能走到规则那份文件”的文件的语法树，别的文件走不到规则，不用解析。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { resolve, scriptKind } from './module-refs.js';

const ENTRY = 'src/main.tsx';
const RULES_FILE = 'modules/lifecycle/shared/deletion-business.ts';
export const RULES_READER = 'deletionBusiness';
export const LOADER = 'loadWithDeletionRules';
const LOAD = '<加载>';

const texts = new Map<string, string>();
function textOf(file: string) {
  let text = texts.get(file);
  if (text === undefined) texts.set(file, (text = readFileSync(file, 'utf8')));
  return text;
}
const codeTarget = (from: string, spec: string) => {
  const target = resolve(from, spec);
  return target && /\.(ts|tsx|mts)$/.test(target) ? target : undefined;
};

let reachRules: Set<string> | undefined;
/** 按引用关系（静态、按需加载、只引类型的都算，宁多勿少）从入口能到、又能走到规则那份文件的文件 */
function towardRules() {
  if (reachRules) return reachRules;
  const graph = new Map<string, string[]>();
  for (const queue = [ENTRY]; queue.length; ) {
    const file = queue.pop() ?? '';
    if (graph.has(file)) continue;
    const targets = ts
      .preProcessFile(textOf(file), true, true)
      .importedFiles.flatMap((i) => codeTarget(file, i.fileName) ?? []);
    graph.set(file, targets);
    queue.push(...targets);
  }
  const found = new Set([RULES_FILE]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const [file, targets] of graph)
      if (!found.has(file) && targets.some((t) => found.has(t))) grown = Boolean(found.add(file));
  }
  return (reachRules = found);
}

/** 一处引用：用到一个名字（a 或 a.b），或按需加载一份文件取其中几个导出（'*' 是全部） */
type Ref =
  | { name: string; prop?: string }
  | { spec: string; picked: string[] | '*'; wrapped: boolean };
type Exported = { local: string } | { target: string; name: string };
type FileInfo = {
  imports: Map<string, { target: string; name: string }>;
  exports: Map<string, Exported>;
  stars: string[];
  decls: Map<string, ts.Node>;
  props: Map<string, Map<string, ts.Node>>;
  /** 加载这份文件当场会跑的代码 */
  load: ts.Node[];
  loadTargets: string[];
};

const bare = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) ? bare(e.expression) : e;
/** 加载时不会当场跑出别的代码的值：函数、类、名字、字面量 */
const deferred = (e: ts.Expression) =>
  ts.isArrowFunction(e) || ts.isFunctionExpression(e) || ts.isClassExpression(e) || ts.isIdentifier(e) || ts.isLiteralExpression(e);
const loadParts = (e: ts.Expression): ts.Node[] => (deferred(bare(e)) ? [] : [bare(e)]);
const propName = (n: ts.PropertyName) =>
  ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n) || ts.isPrivateIdentifier(n) ? n.text : undefined;
const isExported = (s: ts.Node) =>
  ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (s: ts.Node) =>
  ts.canHaveModifiers(s) && (ts.getModifiers(s) ?? []).some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);
const bindingNames = (n: ts.BindingName): string[] =>
  ts.isIdentifier(n) ? [n.text] : n.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : bindingNames(e.name)));

function addImport(info: FileInfo, file: string, s: ts.ImportDeclaration) {
  const target = ts.isStringLiteral(s.moduleSpecifier) ? codeTarget(file, s.moduleSpecifier.text) : undefined;
  const clause = s.importClause;
  if (!target || clause?.phaseModifier === ts.SyntaxKind.TypeKeyword) return;
  info.loadTargets.push(target);
  if (clause?.name) info.imports.set(clause.name.text, { target, name: 'default' });
  const named = clause?.namedBindings;
  if (named && ts.isNamespaceImport(named)) info.imports.set(named.name.text, { target, name: '*' });
  if (named && ts.isNamedImports(named))
    for (const el of named.elements)
      if (!el.isTypeOnly) info.imports.set(el.name.text, { target, name: (el.propertyName ?? el.name).text });
}

function addExport(info: FileInfo, file: string, s: ts.ExportDeclaration) {
  if (s.isTypeOnly) return;
  const spec = s.moduleSpecifier && ts.isStringLiteral(s.moduleSpecifier) ? s.moduleSpecifier.text : undefined;
  const target = spec === undefined ? undefined : codeTarget(file, spec);
  if (spec !== undefined && !target) return;
  if (target) info.loadTargets.push(target);
  if (!s.exportClause) {
    if (target) info.stars.push(target);
  } else if (ts.isNamespaceExport(s.exportClause)) {
    if (target) info.exports.set(s.exportClause.name.text, { target, name: '*' });
  } else
    for (const el of s.exportClause.elements) {
      if (el.isTypeOnly) continue;
      const local = (el.propertyName ?? el.name).text;
      info.exports.set(el.name.text, target ? { target, name: local } : { local });
    }
}

function addVariables(info: FileInfo, s: ts.VariableStatement) {
  for (const d of s.declarationList.declarations) {
    for (const name of bindingNames(d.name)) {
      info.decls.set(name, d);
      if (isExported(s)) info.exports.set(name, { local: name });
    }
    if (!d.initializer) continue;
    const value = bare(d.initializer);
    if (!ts.isIdentifier(d.name) || !ts.isObjectLiteralExpression(value)) {
      info.load.push(...loadParts(d.initializer));
      continue;
    }
    // 打包对象 const A = { … }：各项到用 A.项 时才算用到；展开 …B 加载时就取 B 的各项
    const named = new Map<string, ts.Node>();
    for (const p of value.properties) {
      const name = p.name && propName(p.name);
      if (name !== undefined) named.set(name, p);
      else info.load.push(p);
    }
    info.props.set(d.name.text, named);
  }
}

const infos = new Map<string, FileInfo>();
function analyze(file: string): FileInfo {
  const known = infos.get(file);
  if (known) return known;
  const info: FileInfo = {
    imports: new Map(), exports: new Map(), stars: [], decls: new Map(), props: new Map(), load: [], loadTargets: [],
  };
  const source = ts.createSourceFile(file, textOf(file), ts.ScriptTarget.Latest, true, scriptKind(file));
  for (const s of source.statements) {
    if (ts.isImportDeclaration(s)) addImport(info, file, s);
    else if (ts.isExportDeclaration(s)) addExport(info, file, s);
    else if (ts.isVariableStatement(s)) addVariables(info, s);
    else if (ts.isExportAssignment(s)) {
      info.decls.set('default', s.expression);
      info.exports.set('default', { local: 'default' });
      info.load.push(...loadParts(s.expression));
    } else if (ts.isFunctionDeclaration(s) || ts.isClassDeclaration(s) || ts.isEnumDeclaration(s)) {
      const name = s.name?.text ?? 'default';
      info.decls.set(name, s);
      if (isExported(s)) info.exports.set(isDefault(s) ? 'default' : name, { local: name });
    } else if (!ts.isInterfaceDeclaration(s) && !ts.isTypeAliasDeclaration(s) && !ts.isModuleDeclaration(s)) info.load.push(s);
  }
  infos.set(file, info);
  return info;
}

const isImportCall = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword;
const importSpec = (n: ts.CallExpression) => {
  const arg = n.arguments[0];
  return arg && ts.isStringLiteralLike(arg) ? arg.text : undefined;
};
/** import('x').then((m) => … m.A …) 取的是 A；取法看不出来就算全部 */
function picked(callback: ts.Node | undefined): string[] | '*' {
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return '*';
  const param = callback.parameters[0]?.name;
  if (param && ts.isObjectBindingPattern(param))
    return param.elements.map((e) => (e.propertyName ?? e.name).getText());
  if (!param || !ts.isIdentifier(param)) return '*';
  const names: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === param.text)
      names.push(n.name.text);
    else if (ts.isIdentifier(n) && n.text === param.text) names.push('*');
    else ts.forEachChild(n, visit);
  };
  visit(callback.body);
  return names.includes('*') || !names.length ? '*' : names;
}

const refCache = new Map<ts.Node, Ref[]>();
/** 一段代码里用到的名字和按需加载（类型不算） */
function refsIn(node: ts.Node): Ref[] {
  const cached = refCache.get(node);
  if (cached) return cached;
  const out: Ref[] = [];
  const dynamic = (call: ts.CallExpression, pick: string[] | '*', wrapped: boolean) => {
    const spec = importSpec(call);
    if (spec) out.push({ spec, picked: pick, wrapped });
  };
  const visit = (n: ts.Node, wrapped: boolean): void => {
    if (ts.isTypeNode(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) return;
    if (ts.isIdentifier(n)) out.push({ name: n.text });
    else if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression))
      out.push({ name: n.expression.text, prop: n.name.text });
    else if (ts.isPropertyAccessExpression(n)) visit(n.expression, wrapped);
    else if (ts.isPropertyAssignment(n)) {
      if (ts.isComputedPropertyName(n.name)) visit(n.name, wrapped);
      visit(n.initializer, wrapped);
    } else if (isImportCall(n)) dynamic(n, '*', wrapped);
    else if (
      ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === 'then' && isImportCall(n.expression.expression)
    ) {
      dynamic(n.expression.expression, picked(n.arguments[0]), wrapped);
      n.arguments.forEach((a) => visit(a, wrapped));
    } else if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === LOADER) {
      out.push({ name: LOADER });
      n.arguments.forEach((a) => visit(a, true));
    } else ts.forEachChild(n, (c) => visit(c, wrapped));
  };
  visit(node, false);
  refCache.set(node, out);
  return out;
}

const key = (file: string, name: string) => file + '#' + name;

/** 文件 file 导出的 name（'*' 是全部导出；prop 是只用它的这个属性）落到哪些点，连同加载这份文件 */
function exportNodes(file: string, name: string, prop?: string, seen = new Set<string>()): string[] {
  if (!towardRules().has(file) || seen.has(file + '#' + name)) return [];
  seen.add(file + '#' + name);
  const info = analyze(file);
  const out = [key(file, LOAD)];
  if (name === '*') {
    for (const e of info.exports.keys()) out.push(...exportNodes(file, e, undefined, seen));
    for (const s of info.stars) out.push(...exportNodes(s, '*', undefined, seen));
    return out;
  }
  const e = info.exports.get(name);
  if (e) out.push(...('local' in e ? localNodes(file, e.local, prop) : exportNodes(e.target, e.name, prop, seen)));
  else for (const s of info.stars) out.push(...exportNodes(s, name, prop, seen));
  return out;
}

/** 文件里写的一个名字落到哪些点：本文件的声明（打包对象按属性），或引进来的那个导出 */
function localNodes(file: string, name: string, prop?: string): string[] {
  const info = analyze(file);
  if (info.decls.has(name)) return [key(file, prop && info.props.get(name)?.has(prop) ? name + '.' + prop : name)];
  const imported = info.imports.get(name);
  if (!imported) return [];
  if (imported.name === '*') return exportNodes(imported.target, prop ?? '*');
  return exportNodes(imported.target, imported.name, prop);
}

function edges(node: string, cut: boolean): string[] {
  const at = node.indexOf('#');
  const file = node.slice(0, at);
  const name = node.slice(at + 1);
  const info = analyze(file);
  const [own, prop] = name.split('.');
  const code = name === LOAD ? info.load : [prop ? info.props.get(own)?.get(prop) : info.decls.get(own)];
  const out = name === LOAD ? info.loadTargets.filter((t) => towardRules().has(t)).map((t) => key(t, LOAD)) : [key(file, LOAD)];
  for (const part of code)
    for (const ref of part ? refsIn(part) : []) {
      if (!('spec' in ref)) {
        if (!(cut && ref.name === LOADER)) out.push(...localNodes(file, ref.name, ref.prop));
        continue;
      }
      const target = codeTarget(file, ref.spec);
      if (!target || (cut && ref.wrapped)) continue;
      out.push(...(ref.picked === '*' ? exportNodes(target, '*') : ref.picked.flatMap((p) => exportNodes(target, p))));
    }
  return out;
}

/**
 * 从入口走到 deletionBusiness 的一条路（走不到是 undefined）。cut：包在 loadWithDeletionRules 里的按需加载剪断，
 * loadWithDeletionRules 自己加载规则的那段也不走；不剪断时用来确认这条检查认得出用到规则的路。
 */
export function pathToRules(cut: boolean): string[] | undefined {
  const goal = key(RULES_FILE, RULES_READER);
  const from = new Map<string, string>([[key(ENTRY, LOAD), '']]);
  for (const queue = [key(ENTRY, LOAD)]; queue.length; ) {
    const node = queue.shift() ?? '';
    if (node === goal) {
      const path = [node];
      for (let p = from.get(node); p; p = from.get(p)) path.unshift(p);
      return path;
    }
    for (const next of edges(node, cut))
      if (!from.has(next)) {
        from.set(next, node);
        queue.push(next);
      }
  }
  return undefined;
}
