// 业务模块里基础名字的写法：认得的才算，认不出的报（core-shared-owner 的一部分，module-shared-sides.ts 调，检查在
// module-shared-sides.test.ts，规则见 docs/架构/插座.md“共用层放什么”）。按家数基础名字、合成件成员的用量，靠的是
// “import { X } from 基础的出口”这一句和本文件里怎么用 X；写法认不出就看不出谁真在用、用了哪些成员，所以只有认得的算用量，
// 认不出的一律报。放行名单（认得的）：
// - 引进来：import { X }、import type { X }、import { type X }、import { X as Y }，从基础三个出口或基础共用层引。
// - 普通名字 X：调用、new、JSX 标签、类型、typeof、取成员 X.a、按键取值 X[k]、运算和比较、当参数、写进模板、JSX 属性值、
//   没转出去的函数返回 X、函数返回的新对象和数组里带着 X；存进本文件自己声明、没转出去的变量、对象、数组，本类的实例字段
//   （x = X、this.x = X），顺着那个变量接着认（装着 X 的对象、数组取成员、下标取、解构出来的还是 X）。
// - 基础的常数（数字、字符串，如 MIB、MAX_PAGE_SIZE）只是拿值来用，怎么写都算用了（存进本家常量、请求参数里也一样）。
// - 合成件 X：只认 X.成员（类型里的 X.成员 也算）和点名解构 const { a, b } = X（不带 ...rest），取出的成员照普通名字认。
// 认不出（报）：export … from 基础（转手）；import * as、默认引入、import()、require、import('…') 类型引基础；export { X }、
// export default X 转出；换名或存进变量、对象、数组后转出（export const Y = X、export const kit = { X }、const k = X 再
// export { k }、export type T = X、export import h = X.a、export const { a } = X 合成件、const t = { X } 再
// export const y = t.X、Object.freeze(X)、new Map([[k, X]]) 这类原样装起来的、转出的类的静态字段 static x = X）；转出的函数、
// 转出的对象和类里的方法原样交出 X（return、=>、yield、await：export const get = () => X、export const kit = { get: () => X }）；
// 赋给（=、||=、&&=、??=）不是本文件自己声明的变量（转出去的、参数、全局：kit.a = X、globalThis.a = X）；合成件整个拿来用
// （传参、存变量、展开、下标取）；本地另起和引进来的基础名字同名的绑定（函数里的变量、参数、catch、类型参数……），同名的分不清
// 读的是哪个，不按作用域细分，一律报。
// 认得的边界：当参数传给函数算用了（函数拿去存哪儿不追）；调用本文件函数拿到的不追；类型只认原样换名（X & {} 这类新类型算用了）；
// 普通名字按键取值 X[k] 算用了（普通名字不按成员数，看不出成员也不藏用量）。import x = require()、export = 由 tsc 拦（TS1202、1203）。
// 先按文字筛（module-core-forms-text.ts），看不准的整份解析再认（本文件）。
import { posix } from 'node:path';
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { byText } from './module-core-forms-text.js';
import { isWrapper } from './module-exports.js';
import { scriptKind } from './module-refs.js';
import type { SourceInput } from './module-sockets-names.js';

/** 认法要的：target 是不是基础（出口或共用层）、出口的 name 是不是合成件、常数、只是类型，文件归哪一家 */
export type FormRules = {
  isCore: (target: string) => boolean;
  isComposite: (target: string, name: string) => boolean;
  isConstant: (target: string, name: string) => boolean;
  isType: (target: string, name: string) => boolean;
  owner: (file: string) => string;
};
/** 一个业务模块文件的结果：members 是合成件（键“出口 名字”）认得的成员；plainLines 是认得的 import { } 在哪几行 */
export type FileForms = { problems: { line: number; what: string }[]; members: Map<string, Set<string>>; plainLines: Set<number> };

const ASIDE = '（要用的地方直接从基础的出口引）';
/** 原样装起来的调用：出来的是装着参数的对象、数组（Object.freeze({ X })、new Map([[k, X]])），不算拿 X 来用 */
const HOLDERS = new Set(['Object.freeze', 'Object.seal', 'Object.assign', 'Object.fromEntries', 'Array.of', 'Array.from', 'Map', 'Set', 'WeakMap']);
const ARITHMETIC = new Set([ts.SyntaxKind.PlusToken, ts.SyntaxKind.MinusToken, ts.SyntaxKind.AsteriskToken, ts.SyntaxKind.SlashToken,
  ts.SyntaxKind.PercentToken, ts.SyntaxKind.AsteriskAsteriskToken]);
/** 值原样留下的运算：a || x、a ?? x、a && x */
const KEEPS = new Set([ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.AmpersandAmpersandToken]);
/** 右边原样存进左边的赋值：=、||=、&&=、??= */
const KEEPS_RIGHT = new Set([ts.SyntaxKind.EqualsToken, ts.SyntaxKind.BarBarEqualsToken, ts.SyntaxKind.AmpersandAmpersandEqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken]);
const brief = (n: ts.Node) => n.getText().split(/\r?\n/)[0].trim().slice(0, 60);

/** 常数的声明：const X = 数字、字符串、模板、算式（或标成 number、string、boolean） */
export function isConstantDecl(node: ts.Node) {
  if (!ts.isVariableDeclaration(node) || !(ts.getCombinedNodeFlags(node) & ts.NodeFlags.Const)) return false;
  const kinds = [ts.SyntaxKind.NumberKeyword, ts.SyntaxKind.StringKeyword, ts.SyntaxKind.BooleanKeyword];
  if (node.type && kinds.includes(node.type.kind)) return true;
  const plain = (e: ts.Expression): boolean =>
    ts.isNumericLiteral(e) || ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e) || ts.isTemplateExpression(e) ||
    ts.isBigIntLiteral(e) || e.kind === ts.SyntaxKind.TrueKeyword || e.kind === ts.SyntaxKind.FalseKeyword ||
    (ts.isParenthesizedExpression(e) && plain(e.expression)) || (ts.isPrefixUnaryExpression(e) && ts.isNumericLiteral(e.operand)) ||
    (ts.isBinaryExpression(e) && ARITHMETIC.has(e.operatorToken.kind));
  return !!node.initializer && plain(node.initializer);
}

/** 标识符是不是在读一个变量（不是属性名、声明的名字、引入引出的写法本身） */
function isRead(id: ts.Identifier) {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p)) return p.expression === id;
  if (ts.isQualifiedName(p)) return p.left === id;
  if (ts.isExportSpecifier(p)) return !p.parent.parent.moduleSpecifier && (p.propertyName ?? p.name) === id;
  if (ts.isBindingElement(p)) return p.initializer === id;
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  const named = p as ts.Node & { name?: ts.Node };
  return named.name !== id || ts.isShorthandPropertyAssignment(p);
}

/** 值原样留在里面的一层表达式：(x)、x as T、await x、c ? x : y、a || x、a, x、Object.freeze(x) */
function keptBy(at: ts.Node, p: ts.Node) {
  if ((isWrapper(p) || ts.isAwaitExpression(p)) && p.expression === at) return true;
  if (ts.isConditionalExpression(p)) return p.condition !== at;
  if (ts.isBinaryExpression(p)) return KEEPS.has(p.operatorToken.kind) || (p.operatorToken.kind === ts.SyntaxKind.CommaToken && p.right === at);
  return (ts.isCallExpression(p) || ts.isNewExpression(p)) && !!p.arguments?.some((a) => a === at) && HOLDERS.has(p.expression.getText());
}

/** 值原样往外带的一层：keptBy 那些、[x]、{ k: x }、...x、type T = (X) */
function carrier(at: ts.Node): ts.Node | undefined {
  const p = at.parent;
  if (keptBy(at, p) || ts.isParenthesizedTypeNode(p) || ts.isArrayLiteralExpression(p) || ts.isSpreadElement(p)) return p;
  if ((ts.isPropertyAssignment(p) && p.initializer === at) || ts.isShorthandPropertyAssignment(p) || ts.isSpreadAssignment(p)) return p.parent;
  return ts.isTypeReferenceNode(p) && p.typeName === at && !p.typeArguments ? p : undefined;
}

/** 本文件转出去的名字：带 export 的声明、export { a }、export default a */
function exportedLocals(source: ts.SourceFile) {
  const out = new Set<string>();
  for (const s of source.statements) {
    if (ts.isExportDeclaration(s) && !s.moduleSpecifier && s.exportClause && ts.isNamedExports(s.exportClause))
      for (const e of s.exportClause.elements) out.add((e.propertyName ?? e.name).text);
    if (ts.isExportAssignment(s) && ts.isIdentifier(s.expression)) out.add(s.expression.text);
  }
  return out;
}

/** 声明里起的名字（解构的逐个拆开） */
const boundNames = (b: ts.BindingName): ts.Identifier[] =>
  ts.isIdentifier(b) ? [b] : b.elements.flatMap((e) => (ts.isOmittedExpression(e) ? [] : boundNames(e.name)));

/** 本文件声明的变量（解构出来的也算）：名字 → 那句声明和名字；同名的只记第一处 */
function declaredVariables(source: ts.SourceFile) {
  const out = new Map<string, { decl: ts.VariableDeclaration; id: ts.Identifier }>();
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n)) for (const id of boundNames(n.name)) if (!out.has(id.text)) out.set(id.text, { decl: n, id });
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}

type IsOut = (n: ts.Declaration, name: ts.Node | undefined) => boolean;
/** 这个函数、类成员会被转出去：带 export 的函数和类、转出的常量和 export default，以及放在它们的对象、类里的 */
function outward(node: ts.Node, isOut: IsOut): boolean {
  if (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) return isOut(node, node.name);
  const member = ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node) || ts.isPropertyDeclaration(node);
  let at: ts.Node = member ? node.parent : node;
  if (ts.isClassDeclaration(at)) return isOut(at, at.name);
  for (let up = carrier(at); up; up = carrier(at)) at = up;
  const p = at.parent;
  return ts.isExportAssignment(p) || (ts.isVariableDeclaration(p) && p.initializer === at && boundNames(p.name).some((id) => isOut(p, id)));
}

/** holds 是装着基础名字的对象、数组（取成员、下标取、解构出来的还是它） */
type Tracked = { local: string; label: string; composite?: string; holds?: boolean };
/** 一棵解析好的文件里认写法要的：跟着认的本地变量、记一条、转没转出去、本文件声明的变量 */
type Reader = {
  tracked: Tracked[];
  /** 从基础 import { } 引进来的本地名字（常数也在里面） */
  imported: Set<string>;
  report: (n: ts.Node, what: string) => void;
  isOut: IsOut;
  variable: (name: string) => { decl: ts.VariableDeclaration; id: ts.Identifier } | undefined;
};

function treeReader(source: ts.SourceFile, out: FileForms): Reader {
  const exported = exportedLocals(source);
  let variables: ReturnType<typeof declaredVariables> | undefined;
  return {
    tracked: [],
    imported: new Set(),
    report: (n, what) => {
      out.problems.push({ line: source.getLineAndCharacterOfPosition(n.getStart()).line + 1, what });
    },
    isOut: (n, name) =>
      (ts.getCombinedModifierFlags(n) & ts.ModifierFlags.Export) !== 0 || (!!name && ts.isIdentifier(name) && exported.has(name.text)),
    variable: (name) => (variables ??= declaredVariables(source)).get(name),
  };
}

/** 存进声明（变量、类型别名、import h =、类字段）：转出去的报，没转出去的接着认；是这几种回 true */
function stored(r: Reader, at: ts.Node, label: string, inside: boolean) {
  const p = at.parent;
  const kept = (n: ts.Node, where: string) => r.report(n, '写法认不出：' + label + ' 换名或存进 ' + where + ' 再转出' + ASIDE);
  if ((ts.isVariableDeclaration(p) && p.initializer === at) || (ts.isTypeAliasDeclaration(p) && p.type === at) || ts.isImportEqualsDeclaration(p)) {
    // 从基础名字本身解构是取成员（算用了）；从装着它的对象、数组里解构出来的还是它，接着认
    const single = ts.isIdentifier(p.name);
    for (const id of single || inside ? boundNames(p.name) : [])
      if (r.isOut(p, id)) kept(p, id.text);
      else r.tracked.push({ local: id.text, label, holds: single && inside });
    return true;
  }
  // 类的静态字段跟着类转出去；实例字段和 this.x = X 一样算本类自己用
  if (!ts.isPropertyDeclaration(p) || p.initializer !== at) return false;
  const isStatic = (ts.getCombinedModifierFlags(p) & ts.ModifierFlags.Static) !== 0;
  if (isStatic && outward(p, r.isOut)) kept(p, (p.parent.name?.text ?? '') + '.' + p.name.getText());
  return true;
}

/** 赋值存进左边：只认本文件自己声明、没转出去的变量（this 的字段算本类自己用）；参数、全局、引进来的、转出去的都是别处 */
function assigned(r: Reader, p: ts.BinaryExpression, label: string, inside: boolean) {
  let root: ts.Expression = p.left;
  while (ts.isPropertyAccessExpression(root) || ts.isElementAccessExpression(root)) root = root.expression;
  if (root.kind === ts.SyntaxKind.ThisKeyword) return;
  const own = ts.isIdentifier(root) ? r.variable(root.text) : undefined;
  if (!own || r.isOut(own.decl, own.id)) return r.report(p, '写法认不出：' + label + ' 赋给别处（' + brief(p) + '）');
  r.tracked.push({ local: own.id.text, label, holds: inside || p.left !== root });
}

/** 函数把它原样交出去：return x、yield x、() => x */
const handsBack = (p: ts.Node, at: ts.Node) => ts.isReturnStatement(p) || ts.isYieldExpression(p) || (ts.isArrowFunction(p) && p.body === at);

/** 一处基础名字（或装着它的）往外带到哪一步：转出去、存进声明、函数原样交出去、赋给别处的报，存进本地的接着认 */
function sink(r: Reader, node: ts.Node, label: string, holds = false) {
  let at = node;
  let packed = false;
  for (let up = carrier(at); up; up = carrier(at)) {
    packed ||= ts.isObjectLiteralExpression(up) || ts.isArrayLiteralExpression(up) || ts.isCallLikeExpression(up);
    at = up;
  }
  const p = at.parent;
  const away = '写法认不出：' + label;
  if (ts.isExportSpecifier(p) || ts.isExportAssignment(p)) return r.report(p, away + ' 转出去了' + ASIDE);
  if (stored(r, at, label, holds || packed)) return;
  // 函数返回的新对象、数组里带着的是函数自己算出来的东西，算用了；原样交出 X 本身的才看函数转没转出去
  if (!packed && handsBack(p, at)) {
    const fn = ts.findAncestor(p, ts.isFunctionLike);
    if (fn && outward(fn, r.isOut)) r.report(fn, away + ' 由转出的函数原样交出去' + ASIDE);
    return;
  }
  if (ts.isBinaryExpression(p) && KEEPS_RIGHT.has(p.operatorToken.kind) && p.right === at) assigned(r, p, label, holds || packed);
}

/** 解构合成件点名的一项：键（不带 ...rest、名字不是解构） */
const keyOf = (e: ts.BindingElement) =>
  !e.dotDotDotToken && ts.isIdentifier(e.name) && (!e.propertyName || ts.isIdentifier(e.propertyName) || ts.isStringLiteral(e.propertyName))
    ? (e.propertyName ?? e.name).text : undefined;

/** 合成件的一处：X.成员（类型里的也算）、点名解构认得，记下成员；别的都是整个拿来用 */
function useComposite(r: Reader, members: Set<string> | undefined, t: Tracked, id: ts.Identifier) {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) {
    const m = (ts.isQualifiedName(p) ? p.right : p.name).text;
    members?.add(m);
    return sink(r, p, t.label + '.' + m);
  }
  const decl = ts.isVariableDeclaration(p) && p.initializer === id ? p : undefined;
  const pattern = decl && ts.isObjectBindingPattern(decl.name) ? decl.name.elements : undefined;
  if (!decl || !pattern || pattern.some((e) => !keyOf(e)))
    return r.report(id, '写法认不出：合成件 ' + t.label + ' 整个拿来用（只认 ' + t.label + '.成员 和 const { 成员 } = ' + t.label + '）');
  for (const e of pattern) {
    const key = keyOf(e) ?? '';
    members?.add(key);
    if (!ts.isIdentifier(e.name)) continue;
    if (r.isOut(decl, e.name)) r.report(decl, '写法认不出：' + t.label + '.' + key + ' 换名或存进 ' + e.name.text + ' 再转出' + ASIDE);
    else r.tracked.push({ local: e.name.text, label: t.label + '.' + key });
  }
}

/** 普通名字（或装着它的本地变量）的一处；装着它的取成员、下标取出来的还是它 */
function usePlain(r: Reader, t: Tracked, id: ts.Identifier) {
  let at: ts.Node = id;
  while (isWrapper(at.parent) && at.parent.expression === at) at = at.parent;
  const q = at.parent;
  const opened = t.holds && (ts.isPropertyAccessExpression(q) || ts.isElementAccessExpression(q)) && q.expression === at;
  if (opened) sink(r, q, t.label);
  else sink(r, id, t.label, t.holds);
}

/** 引基础的那一处写的模块路径：import、export … from、import('…') 类型、import()、require() */
function specOf(n: ts.Node) {
  if (ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) return n.moduleSpecifier;
  if (ts.isImportTypeNode(n)) return ts.isLiteralTypeNode(n.argument) ? n.argument.literal : undefined;
  if (!ts.isCallExpression(n)) return undefined;
  const loads = n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require');
  return loads ? n.arguments[0] : undefined;
}

/** 引基础的一处：import { } 记下引了什么、在哪行，export … from 是转手，别的引法认不出 */
function entry(n: ts.Node, target: string, r: Reader, out: FileForms, rules: FormRules & { file: string }) {
  const clause = ts.isImportDeclaration(n) ? n.importClause : undefined;
  if (clause && !clause.name && clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
    out.plainLines.add(n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1);
    for (const e of clause.namedBindings.elements) {
      const name = (e.propertyName ?? e.name).text;
      r.imported.add(e.name.text);
      const key = rules.isComposite(target, name) ? target + ' ' + name : undefined;
      if (key) out.members.set(key, out.members.get(key) ?? new Set());
      if (!rules.isConstant(target, name)) r.tracked.push({ local: e.name.text, label: name, composite: key });
    }
  } else if (ts.isExportDeclaration(n)) {
    const names = n.exportClause && ts.isNamedExports(n.exportClause) ? n.exportClause.elements.map((e) => (e.propertyName ?? e.name).text) : [brief(n)];
    r.report(n, rules.owner(rules.file) + ' 转出基础的 ' + names.join('、') + '（要用直接从基础的出口引）');
  } else r.report(n, '写法认不出：' + brief(n) + '（基础的名字只认 import { X } from 基础的出口）');
}

/** 另起绑定的声明（变量、参数、解构、函数、类、接口、类型、枚举、命名空间、类型参数）；属性名、方法名不算 */
const BINDS = new Set([ts.SyntaxKind.VariableDeclaration, ts.SyntaxKind.BindingElement, ts.SyntaxKind.Parameter,
  ts.SyntaxKind.FunctionDeclaration, ts.SyntaxKind.FunctionExpression, ts.SyntaxKind.ClassDeclaration, ts.SyntaxKind.ClassExpression,
  ts.SyntaxKind.InterfaceDeclaration, ts.SyntaxKind.TypeAliasDeclaration, ts.SyntaxKind.EnumDeclaration, ts.SyntaxKind.ModuleDeclaration,
  ts.SyntaxKind.TypeParameter, ts.SyntaxKind.ImportEqualsDeclaration]);
const binds = (id: ts.Identifier) => BINDS.has(id.parent.kind) && (id.parent as ts.Node & { name?: ts.Node }).name === id;

/** 认不出写法的整份解析着认 */
function byTree(file: string, text: string, input: SourceInput, rules: FormRules): FileForms {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const out: FileForms = { problems: [], members: new Map(), plainLines: new Set() };
  const r = treeReader(source, out);
  const reads = new Map<string, ts.Identifier[]>();
  const bound: ts.Identifier[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && isRead(n)) reads.set(n.text, [...(reads.get(n.text) ?? []), n]);
    if (ts.isIdentifier(n) && binds(n)) bound.push(n);
    const spec = specOf(n);
    const target = spec && ts.isStringLiteralLike(spec) && spec.text.startsWith('.') ? input.resolve(file, spec.text) : null;
    if (target && rules.isCore(target)) entry(n, target, r, out, { ...rules, file });
    ts.forEachChild(n, visit);
  };
  visit(source);
  // 本地另起的同名绑定（函数里的变量、参数……）分不清读的是不是基础的，一律报
  for (const id of bound.filter((b) => r.imported.has(b.text)))
    r.report(id, '写法认不出：' + id.text + ' 和从基础引进来的名字重名（本地另起的同名绑定分不清是不是基础的，换个名字）');
  const seen = new Set<string>();
  for (let i = 0; i < r.tracked.length; i++) {
    // 一个变量里可能装着几个基础名字，按名字分开认
    const t = r.tracked[i];
    if (seen.has(t.local + ' ' + t.label)) continue;
    seen.add(t.local + ' ' + t.label);
    for (const id of reads.get(t.local) ?? [])
      if (t.composite) useComposite(r, out.members.get(t.composite), t, id);
      else usePlain(r, t, id);
  }
  return out;
}

/** files（业务模块里引基础的文件）各自的写法：认不出的报，归那一家；合成件认得的成员、认得的引入在哪几行给数用量用 */
export function coreForms(source: SourceInput, files: string[], rules: FormRules) {
  // 同一个目录里同一个写法落到同一个文件：每份引用都要认两遍（引入句、全部引用），按目录记住省得重复找
  const resolved = new Map<string, string | null>();
  const resolve: SourceInput['resolve'] = (from, spec) => {
    const at = posix.dirname(from) + ' ' + spec;
    if (!resolved.has(at)) resolved.set(at, source.resolve(from, spec));
    return resolved.get(at) ?? null;
  };
  const input = { read: source.read, resolve };
  const byFile = new Map(files.map((f) => {
    const text = input.read(f);
    return [f, byText(f, text, input, rules) ?? byTree(f, text, input, rules)] as const;
  }));
  const problems: Violation[] = [...byFile].flatMap(([file, found]) => found.problems.map((p) => ({ module: rules.owner(file), file, ...p })));
  return {
    problems: problems.filter((p, i) => problems.findIndex((q) => q.file === p.file && q.line === p.line && q.what === p.what) === i),
    covers: (file: string) => byFile.has(file),
    plainAt: (file: string, line: number) => byFile.get(file)?.plainLines.has(line) ?? false,
    members: (file: string, target: string, name: string) => byFile.get(file)?.members.get(target + ' ' + name),
  };
}
