// 插座值收口的判定：规则、放行名单和登记表在 module-socket-windows.ts 开头，检查在 module-socket-windows.test.ts。
import ts from 'typescript';
import { isLazyEntry } from './module-map.js';
import { refsOf, resolve, scriptKind } from './module-refs.js';
import { isSocketPath } from './module-sockets-files.js';
import type { SocketWindow } from './module-socket-windows.js';

export type Source = { file: string; text: string };
type Id = ts.Identifier;
type Also = NonNullable<SocketWindow['also']>[number];

const moduleDir = (f: string) => /^modules\/[^/]+/.exec(f)?.[0] ?? '';
const sideOf = (f: string) => (/^modules\/[^/]+\/web\//.test(f) ? '前端' : '服务端');
/** 一条登记管哪一侧：看窗口，没有窗口看例外文件 */
const entrySide = (w: SocketWindow) => sideOf(w.window ?? w.also?.[0]?.file ?? '');
/** 使用方文件：模块的 server/、schema/、web/，插座文件除外 */
export const isUserFile = (f: string) => /^modules\/[^/]+\/(?:server|schema|web)\//.test(f) && !isSocketPath(f);
const isOtherSocketSide = (from: string, target: string) => {
  const m = /^(modules\/([^/]+))\/(?:server|schema|web)\//.exec(target);
  return !!m && m[2] !== 'core' && m[1] !== moduleDir(from);
};
const isValueName = (n: string) => /^[a-z]/.test(n);
const isExported = (n: ts.Node) => ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const unwrapParens = (n: ts.Node): ts.Node => (ts.isParenthesizedExpression(n.parent) ? unwrapParens(n.parent) : n);

/** 名字出现的位置不是引用（属性名、键名这些）；别的位置一律当引用，交给各角色的放行名单认 */
function isNameSlot(n: Id) {
  const p = n.parent;
  return (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) ||
    (ts.isBindingElement(p) && p.propertyName === n) || (ts.isQualifiedName(p) && p.right === n) ||
    ((ts.isJsxAttribute(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p)) && p.name === n) ||
    ts.isImportSpecifier(p) || (ts.isExportSpecifier(p) && p.propertyName !== undefined && p.name === n);
}
/** 从引用往外的成员链 x.a.b（值）或 typeof x.a.b（类型）；top 是链的最外层节点 */
function chainOf(n: Id): { chain: string[]; top: ts.Node; typeQuery: boolean } {
  const chain: string[] = [];
  let cur: ts.Node = n;
  for (;;) {
    const up = cur.parent;
    if (ts.isPropertyAccessExpression(up) && up.expression === cur) chain.push(up.name.text);
    else if (ts.isQualifiedName(up) && up.left === cur) chain.push(up.right.text);
    else break;
    cur = up;
  }
  return { chain, top: cur, typeQuery: ts.isTypeQueryNode(cur.parent) && cur.parent.exprName === cur };
}
const isCallee = (top: ts.Node) => {
  const t = unwrapParens(top);
  return (ts.isCallExpression(t.parent) || ts.isNewExpression(t.parent)) && t.parent.expression === t;
};

type Parsed = { sf: ts.SourceFile; at: (n: ts.Node) => string };
const parsedCache = new Map<string, { text: string; p: Parsed }>();
function parse({ file, text }: Source): Parsed {
  const hit = parsedCache.get(file);
  if (hit?.text === text) return hit.p;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const p = { sf, at: (n: ts.Node) => file + ':' + (sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1) };
  parsedCache.set(file, { text, p });
  return p;
}
/** 文件里叫这些名字的全部引用（不进 import 语句） */
function refsTo(sf: ts.SourceFile, names: (name: string) => boolean) {
  const out: Id[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isIdentifier(n) && names(n.text) && !isNameSlot(n)) out.push(n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

// ---------- 第 1 步：引别家插座侧出口、引本模块窗口的写法 ----------
type Imports = { sockets: Map<string, string>; fromWindow: Map<string, { window: string; name: string }>; problems: string[] };
type Target = { target: string; what: '别家出口' | '窗口' };

/** 只认 import { 名字 } from（可以换名、可以只引类型）和按需加载入口的 import()；别的写法都报 */
function importsOf(file: string, { sf, at }: Parsed, windowFiles: Set<string>): Imports {
  const imports: Imports = { sockets: new Map(), fromWindow: new Map(), problems: [] };
  const kind = (spec: ts.Node | undefined): Target | undefined => {
    const target = spec && ts.isStringLiteralLike(spec) ? resolve(file, spec.text) : null;
    if (!target) return undefined;
    if (isOtherSocketSide(file, target)) return { target, what: '别家出口' };
    return windowFiles.has(target) && target !== file && moduleDir(target) === moduleDir(file) ? { target, what: '窗口' } : undefined;
  };
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return namedImport(n, kind(n.moduleSpecifier), imports, at);
    const problem = otherForm(n, kind, at);
    if (problem) imports.problems.push(problem);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return imports;
}
function namedImport(n: ts.ImportDeclaration, k: Target | undefined, imports: Imports, at: Parsed['at']) {
  if (!k) return;
  const c = n.importClause;
  const nb = c?.namedBindings;
  if (!c || c.name || !nb || !ts.isNamedImports(nb)) {
    imports.problems.push(at(n) + ' 引' + k.what + ' ' + k.target + ' 的写法认不出：只许 import { 名字 } from');
    return;
  }
  for (const el of nb.elements) {
    const name = (el.propertyName ?? el.name).text;
    if (!isValueName(name)) continue;
    if (k.what === '别家出口') imports.sockets.set(el.name.text, name);
    else imports.fromWindow.set(el.name.text, { window: k.target, name });
  }
}
/** import 语句以外引到别家出口、窗口的写法：都认不出（按需加载入口的 import() 除外） */
function otherForm(n: ts.Node, kind: (spec: ts.Node | undefined) => Target | undefined, at: Parsed['at']) {
  if (ts.isExportDeclaration(n) && n.moduleSpecifier) {
    const k = kind(n.moduleSpecifier);
    return k && at(n) + ' 从' + k.what + ' ' + k.target + ' 转出（export … from）：' +
      (k.what === '窗口' ? '窗口交出的东西别再转一手，用的文件直接从窗口引' : '别家插座值只由登记的窗口引');
  }
  const loader = ts.isCallExpression(n) && (n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require'));
  if (loader) {
    const k = kind(n.arguments[0]);
    const lazy = k?.what === '别家出口' && n.expression.kind === ts.SyntaxKind.ImportKeyword && isLazyEntry(k.target);
    return k && !lazy && at(n) + ' 运行时加载' + k.what + ' ' + k.target + '，看不出引了哪些名字：改成 import { 名字 } from';
  }
  if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)) {
    const k = kind(n.argument.literal);
    return k && at(n) + " 类型里写 import('…') 引" + k.what + '，认不出：改成 import type { 名字 } from';
  }
  if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && kind(n.moduleReference.expression))
    return at(n) + ' import = require 引别家出口，认不出：改成 import { 名字 } from';
  return undefined;
}

// ---------- 例外文件 ----------
/** 例外文件：只许直接调用登记的成员 x.成员(…)、或把它直接插进模板字符串 `${x.成员}`，成员链要和登记的一字不差；登记的成员都要还在用 */
function judgeException(refs: Id[], w: SocketWindow, also: Also, at: Parsed['at']) {
  const out: string[] = [];
  const called = new Set<string>();
  const rest = w.window ? '，别的从窗口 ' + w.window + ' 取' : '，别的要用就开窗口登记';
  for (const n of refs) {
    const { chain, top, typeQuery } = chainOf(n);
    const member = chain.join('.');
    const direct = unwrapParens(top) === top && (isCallee(top) || (ts.isTemplateSpan(top.parent) && top.parent.expression === top));
    if (!typeQuery && also.members.includes(member) && direct) called.add(member);
    else out.push(at(n) + ' 例外文件里 ' + w.socket + (member ? '.' + member : '') + ' 的写法认不出：只许直接调用 ' +
      also.members.map((m) => w.socket + '.' + m + '(…)').join('、') + '，或直接插进模板字符串 ${' + w.socket + '.成员}（' + also.why + '）' + rest);
  }
  for (const m of also.members.filter((x) => !called.has(x))) out.push(also.file + ' 已不用 ' + w.socket + '.' + m + '：删掉 socketWindows 里这条例外的这个成员');
  return out;
}

// ---------- 窗口文件 ----------
/** 窗口交出的一样东西：导出名，往里的成员路径（空的是导出名本身就是一个成员、一个函数） */
type Exposed = { name: string; path: string[] };
const isPick = (t: ts.TypeNode): t is ts.TypeReferenceNode =>
  ts.isTypeReferenceNode(t) && ts.isIdentifier(t.typeName) && t.typeName.text === 'Pick' && t.typeArguments?.length === 2;
/** Pick 的键：字符串字面量和它们的联合；别的写法交回 null */
function pickKeys(k: ts.TypeNode): string[] | null {
  if (ts.isLiteralTypeNode(k) && ts.isStringLiteral(k.literal)) return [k.literal.text];
  if (!ts.isUnionTypeNode(k)) return null;
  const parts = k.types.map(pickKeys);
  return parts.every((x) => x !== null) ? parts.flat() : null;
}
/** 收窄类型里写出的成员路径；认不出交回 null */
function narrowPaths(t: ts.TypeNode, prefix: string[] = []): string[][] | null {
  if (isPick(t)) {
    const keys = t.typeArguments?.[1];
    return (keys && pickKeys(keys)?.map((k) => [...prefix, k])) ?? null;
  }
  const member = (m: ts.TypeElement) => {
    if (!ts.isPropertySignature(m) || !ts.isIdentifier(m.name) || !m.type) return null;
    const inner = isPick(m.type) || ts.isTypeLiteralNode(m.type) || ts.isIntersectionTypeNode(m.type);
    return inner ? narrowPaths(m.type, [...prefix, m.name.text]) : [[...prefix, m.name.text]];
  };
  const parts = ts.isIntersectionTypeNode(t) ? t.types.map((x) => narrowPaths(x, prefix)) : ts.isTypeLiteralNode(t) ? t.members.map(member) : [null];
  return parts.length && parts.every((x) => x !== null) ? parts.flat() : null;
}
/** 解构只许 { a, b: c }：不许 ...rest、默认值、往里再解构、算出来的键 */
const plainPattern = (b: ts.BindingName): b is ts.ObjectBindingPattern =>
  ts.isObjectBindingPattern(b) &&
  b.elements.every((e) => !e.dotDotDotToken && !e.initializer && ts.isIdentifier(e.name) && (!e.propertyName || ts.isIdentifier(e.propertyName)));

const windowForms = '窗口文件只放这几种：import；type 别名（不带类型参数）；export const 名: 收窄类型 = 插座值；const { a } = 插座值 加 export const 名 = { a }；' +
  'export const { a } = 插座值[.成员]；export const 名 = (参数) => 插座值.成员(…)';

/** 窗口里一句 import（W0） */
function windowImport(file: string, st: ts.ImportDeclaration, registered: Set<string>, at: Parsed['at']) {
  const out: string[] = [];
  const target = ts.isStringLiteral(st.moduleSpecifier) ? resolve(file, st.moduleSpecifier.text) : null;
  const c = st.importClause;
  const named = c?.namedBindings && ts.isNamedImports(c.namedBindings) ? c.namedBindings.elements : [];
  const typeOnly = !!c && (c.phaseModifier === ts.SyntaxKind.TypeKeyword || (!c.name && !!c.namedBindings && named.length > 0 && named.every((e) => e.isTypeOnly)));
  if (named.some((e) => e.name.text === 'Pick')) out.push(at(st) + ' 窗口里不许引进叫 Pick 的名字（收窄只认内置的 Pick）');
  if (target && isOtherSocketSide(file, target)) {
    for (const e of named.filter((x) => isValueName((x.propertyName ?? x.name).text) && !registered.has((x.propertyName ?? x.name).text)))
      out.push(at(e) + ' 窗口引了没登记给它的插座值 ' + (e.propertyName ?? e.name).text + '：一个窗口只引 socketWindows 里登记给它的');
  } else if (!typeOnly) out.push(at(st) + ' 窗口里引了别的值：窗口只引它登记的插座值和类型，别的逻辑放到用的文件里');
  return out;
}

type WindowState = { sf: ts.SourceFile; locals: Map<string, string>; claimed: Set<ts.Node>; rebuilt: Set<string>; exposed: Exposed[]; problems: string[]; at: Parsed['at'] };
const socketLocal = (s: WindowState, e: ts.Node | undefined): e is Id => !!e && ts.isIdentifier(e) && s.locals.has(e.text);
const headOf = (s: WindowState, e: ts.Node): Id | undefined =>
  ts.isPropertyAccessExpression(e) ? headOf(s, e.expression) : socketLocal(s, e) ? e : undefined;

/** 窗口里一句 const 的拆解：唯一的声明、初始值、导出名、带不带 export */
type Decl = { d: ts.VariableDeclaration; init: ts.Expression; name: string; exported: boolean };
/** W1 export const 名: 收窄类型 = 插座值 */
function w1(s: WindowState, { d, init, name, exported }: Decl) {
  if (!exported || !ts.isIdentifier(d.name) || !d.type || !socketLocal(s, init)) return false;
  const paths = narrowPaths(d.type);
  s.claimed.add(init);
  if (paths) s.exposed.push(...paths.map((path) => ({ name, path })));
  else s.problems.push(s.at(d) + ' 窗口交出的 ' + s.locals.get(init.text) + " 没收窄，或收窄的写法认不出：类型只许写 Pick<…, '成员' | '成员'>、{ 成员: 类型 }（往里可以再套这两种）和它们的交叉");
  return true;
}
/** W2 前半 const { a, b: c } = 插座值 */
function w2Destructure(s: WindowState, { d, init, exported }: Decl) {
  if (exported || !plainPattern(d.name) || !socketLocal(s, init)) return false;
  s.claimed.add(init);
  for (const e of d.name.elements) s.rebuilt.add(e.name.getText(s.sf));
  return true;
}
/** W2 后半 export const 名 = { a, c }：只许简写或“键: 解构出的名” */
function w2Rebuild(s: WindowState, { d, init, name, exported }: Decl) {
  const rebuilt = (p: ts.ObjectLiteralElementLike) => (ts.isShorthandPropertyAssignment(p) && s.rebuilt.has(p.name.text)) ||
    (ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && ts.isIdentifier(p.initializer) && s.rebuilt.has(p.initializer.text));
  if (!exported || !ts.isIdentifier(d.name) || d.type || !ts.isObjectLiteralExpression(init) || !init.properties.length || !init.properties.every(rebuilt)) return false;
  s.exposed.push(...init.properties.map((p) => ({ name, path: [p.name?.getText(s.sf) ?? ''] })));
  return true;
}
/** W3 export const { a, b: c } = 插座值[.成员] */
function w3(s: WindowState, { d, init, exported }: Decl) {
  const head = headOf(s, init);
  if (!exported || !plainPattern(d.name) || !head) return false;
  s.claimed.add(head);
  s.exposed.push(...d.name.elements.map((e) => ({ name: e.name.getText(s.sf), path: [] })));
  return true;
}
/** W4 export const 名 = (参数) => 插座值.成员[.成员](…) */
function w4(s: WindowState, { d, init, name, exported }: Decl) {
  const callee = ts.isArrowFunction(init) && ts.isCallExpression(init.body) && ts.isPropertyAccessExpression(init.body.expression) ? headOf(s, init.body.expression) : undefined;
  if (!exported || !ts.isIdentifier(d.name) || !callee) return false;
  s.claimed.add(callee);
  s.exposed.push({ name, path: [] });
  return true;
}

/** 窗口里一句 const：认得 W1–W4 中的哪一种就记下交出的东西，认不出交回 false */
function windowConst(s: WindowState, st: ts.VariableStatement): boolean {
  const list = st.declarationList;
  const d = list.flags & ts.NodeFlags.Const && list.declarations.length === 1 ? list.declarations[0] : undefined;
  const init = d?.initializer;
  if (!d || !init) return false;
  const decl = { d, init, name: d.name.getText(s.sf), exported: isExported(st) };
  return [w1, w2Destructure, w2Rebuild, w3, w4].some((form) => form(s, decl));
}

/** 窗口文件：每句顶层语句都要是认得的六种之一，每处插座值引用都要落在这几种里认得的位置 */
function judgeWindow(file: string, { sf, at }: Parsed, locals: Map<string, string>, registered: Set<string>) {
  const s: WindowState = { sf, locals, claimed: new Set(), rebuilt: new Set(), exposed: [], problems: [], at };
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) s.problems.push(...windowImport(file, st, registered, at));
    else if (ts.isTypeAliasDeclaration(st) && !st.typeParameters && st.name.text !== 'Pick') continue; // W5，里面的插座值引用只能是 typeof，下面统一认
    else if (!ts.isVariableStatement(st) || !windowConst(s, st)) s.problems.push(at(st) + ' 窗口里这句认不出（' + ts.SyntaxKind[st.kind] + '）：' + windowForms);
  }
  for (const n of refsTo(sf, (x) => locals.has(x)))
    if (!s.claimed.has(n) && !chainOf(n).typeQuery) s.problems.push(at(n) + ' 窗口里 ' + n.text + ' 用在认不出的位置（' + ts.SyntaxKind[n.parent.kind] + '）：' + windowForms);
  return { problems: s.problems, exposed: s.exposed };
}

/** 从窗口取了名字的文件怎么用它：点成员、typeof、解构认得；带成员路径的窗口值整个传、存、展开认不出 */
function windowUses(sf: ts.SourceFile, fromWindow: Imports['fromWindow'], at: Parsed['at'], pathful: (window: string, name: string) => boolean) {
  const chains = new Map<string, string[][]>();
  const problems: string[] = [];
  for (const n of refsTo(sf, (x) => fromWindow.has(x))) {
    const from = fromWindow.get(n.text);
    if (!from) continue;
    const key = from.window + '|' + from.name;
    const list = chains.get(key) ?? [];
    chains.set(key, list);
    const { chain, top, typeQuery } = chainOf(n);
    const p = top.parent;
    if (ts.isVariableDeclaration(p) && p.initializer === top && plainPattern(p.name)) list.push(...p.name.elements.map((e) => [...chain, (e.propertyName ?? e.name).getText(sf)]));
    else if (chain.length) list.push(chain);
    else if (!pathful(from.window, from.name)) list.push([]);
    else if (!typeQuery)
      problems.push(at(n) + ' 把窗口交出的 ' + from.name + ' 整个拿去用（' + ts.SyntaxKind[p.kind] + '），看不出用了哪些成员：点出要用的成员，或解构 const { 成员 } = ' + n.text);
  }
  return { chains, problems };
}

const startsWith = (chain: string[], prefix: string[]) => prefix.every((m, i) => chain[i] === m);

// ---------- 总的 ----------
type Judged = { s: Source; p: Parsed; imports: Imports };

/** 取数：照 refsOf 的引用（不按文字筛），引了别家插座侧出口（不全是类型名）或本模块窗口的整份解析 */
function collect(users: Source[], windowFiles: Set<string>, out: string[]) {
  const judged: Judged[] = [];
  const direct = new Map<string, Set<string>>();
  for (const s of users) {
    const refs = refsOf(s.file, s.text);
    const touches = refs.some((r) => r.target !== null && ((isOtherSocketSide(s.file, r.target) && !(r.how === 'import' && r.names && !r.names.some(isValueName))) || windowFiles.has(r.target)));
    if (!touches) continue;
    const p = parse(s);
    const imports = importsOf(s.file, p, windowFiles);
    out.push(...imports.problems);
    judged.push({ s, p, imports });
    for (const socket of new Set(imports.sockets.values())) {
      const key = moduleDir(s.file) + '|' + sideOf(s.file) + '|' + socket;
      direct.set(key, (direct.get(key) ?? new Set()).add(s.file));
    }
  }
  return { judged, direct };
}

/** 一个文件按它对每个插座值的角色（窗口、例外、该走窗口、没登记）判 */
function judgeFile({ s, p, imports }: Judged, windows: readonly SocketWindow[], windowFiles: Set<string>, exposedBy: Map<string, Exposed[]>) {
  const out: string[] = [];
  const { file } = s;
  const entry = (socket: string) => windows.find((w) => w.module === moduleDir(file) && w.socket === socket && entrySide(w) === sideOf(file));
  const roleOf = (socket: string) => {
    const w = entry(socket);
    return !w ? '没登记' : w.window === file ? '窗口' : w.also?.some((a) => a.file === file) ? '例外' : '该走窗口';
  };
  const by = (role: string) => new Map([...imports.sockets].filter(([, socket]) => roleOf(socket) === role));
  for (const socket of new Set(by('该走窗口').values())) {
    const w = entry(socket);
    out.push(file + ' 直接引 ' + socket + '：' + moduleDir(file) + (w?.window ? ' 只经窗口 ' + w.window + ' 用它，从窗口取' : ' 只在登记的例外文件里调它的登记口子，别的要用就开窗口登记'));
  }
  for (const socket of new Set(by('没登记').values()))
    out.push(file + ' 直接引 ' + socket + '：别家插座值只经登记的窗口或例外引——开窗口（或并进本模块这一侧已有的窗口）登记进 tests/checks/module-socket-windows.ts 的 socketWindows，' +
      '用的文件从窗口取；只调登记口子的登记成例外');
  if (windowFiles.has(file)) {
    const registered = new Set(windows.filter((w) => w.window === file).map((w) => w.socket));
    const w = judgeWindow(file, p, by('窗口'), registered);
    out.push(...w.problems);
    exposedBy.set(file, w.exposed);
  }
  for (const [local, socket] of by('例外')) {
    const w = entry(socket);
    const also = w?.also?.find((a) => a.file === file);
    if (w && also) out.push(...judgeException(refsTo(p.sf, (x) => x === local), w, also, p.at));
  }
  return out;
}

/** 窗口不许多交：交出的每样东西，本模块同一侧要有文件从窗口引进来并用到 */
function unusedExposed(judged: Judged[], exposedBy: Map<string, Exposed[]>) {
  const out: string[] = [];
  const usedChains = new Map<string, string[][]>();
  const pathful = (window: string, name: string) => !!exposedBy.get(window)?.some((e) => e.name === name && e.path.length > 0);
  for (const { s, p, imports } of judged) {
    const fromWindow = new Map([...imports.fromWindow].filter(([, v]) => sideOf(v.window) === sideOf(s.file)));
    if (!fromWindow.size) continue;
    const uses = windowUses(p.sf, fromWindow, p.at, pathful);
    out.push(...uses.problems);
    for (const [key, list] of uses.chains) usedChains.set(key, [...(usedChains.get(key) ?? []), ...list]);
  }
  for (const [window, exposed] of exposedBy)
    for (const e of exposed) {
      const used = usedChains.get(window + '|' + e.name) ?? [];
      if (!used.some((c) => e.path.length === 0 || startsWith(c, e.path) || (c.length > 0 && startsWith(e.path, c))))
        out.push(window + ' 交出的 ' + [e.name, ...e.path].join('.') + ' 本模块别处没人用：从窗口里删掉');
    }
  return out;
}

/** 登记表过期：窗口、例外文件不在了或不再引这个插座值 */
function staleEntries(windows: readonly SocketWindow[], users: Source[], direct: Map<string, Set<string>>) {
  const out: string[] = [];
  const has = (f: string) => users.some((s) => s.file === f);
  for (const w of windows) {
    const files = direct.get(w.module + '|' + entrySide(w) + '|' + w.socket);
    for (const f of [w.window, ...(w.also ?? []).map((a) => a.file)])
      if (f && moduleDir(f) !== w.module) out.push(f + ' 要在使用方 ' + w.module + ' 里');
    if (!w.window && !w.also?.length) out.push(w.module + ' 的 ' + w.socket + ' 登记了却没有窗口也没有例外：删掉这条');
    if (w.window && !has(w.window)) out.push('登记的窗口 ' + w.window + ' 不在了：删掉 socketWindows 里这条');
    else if (w.window && !files?.has(w.window)) out.push('登记的窗口 ' + w.window + ' 没引 ' + w.socket + '：改正或删掉 socketWindows 里这条');
    for (const a of w.also ?? [])
      if (!has(a.file) || !files?.has(a.file)) out.push('登记的例外 ' + a.file + ' 不在了或已不直接引 ' + w.socket + '：删掉 socketWindows 里这条例外');
  }
  return out;
}

/** 一组文件（路径、内容）按登记表 windows 判，插座值没收口的地方 */
export function socketWindowViolationsIn(sources: Source[], windows: readonly SocketWindow[]) {
  const out: string[] = [];
  const users = sources.filter((s) => isUserFile(s.file));
  const windowFiles = new Set(windows.flatMap((w) => (w.window ? [w.window] : [])));
  const { judged, direct } = collect(users, windowFiles, out);
  const exposedBy = new Map<string, Exposed[]>();
  for (const j of judged) out.push(...judgeFile(j, windows, windowFiles, exposedBy));
  out.push(...unusedExposed(judged, exposedBy));
  out.push(...staleEntries(windows, users, direct));
  return [...new Set(out)];
}
