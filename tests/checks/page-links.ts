// 页面表（docs/生成/页面表.md）要的两样静态扫描，只解析语法树、不加载代码：
// 1) 各模块 shared/page-routes.ts 经 pageRegistry.register 登记了哪些页面编号、记录链接种类（页面编号归哪份文件、哪个模块）；
// 2) 服务端和共用层的源码经 pageHref、flowDocHref、pageRegistry.recordHref / recordLink 递出哪些页面、带哪些参数。
// 页面或参数是变量的记“不定”（照原样写出那次调用）；扫不准的写法（把这几样换名引入、当值传，登记的不是本文件里写出的对象）直接报错，不静默漏掉。
// 给 scripts/docs-gen/page-doc.ts 生成页面表；回归样例在 tests/checks/page-links.test.ts。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { all, files, isServerPath, isSharedPath } from './module-refs.js';

export const PAGE_ENGINE = 'modules/core/shared/pages.ts';
/** 各模块共用层的页面登记文件：一律叫 shared/page-routes.ts（web/pages.ts 是按需加载的页面入口，不是这个） */
export const isPageRoutesFile = (f: string) => /^modules\/[a-z]+(?:-[a-z]+)*\/shared\/page-routes\.ts$/.test(f);
export const pageRoutesFiles = () => files('modules').filter(isPageRoutesFile).sort();

const parse = (file: string, text: string) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const at = (source: ts.SourceFile, node: ts.Node) => `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
/** 一次调用的原文，空白并成一个空格 */
const flat = (source: ts.SourceFile, node: ts.Node) => node.getText(source).replace(/\s+/g, ' ');

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** 对象字面量，或同一文件里赋了对象字面量的常量 */
function objectOf(source: ts.SourceFile, e: ts.Expression): ts.ObjectLiteralExpression | undefined {
  const x = unwrap(e);
  if (ts.isObjectLiteralExpression(x)) return x;
  if (!ts.isIdentifier(x)) return undefined;
  let init: ts.Expression | undefined;
  const visit = (n: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === x.text) init = n.initializer;
    else ts.forEachChild(n, visit);
  };
  visit(source);
  const value = init && unwrap(init);
  return value && ts.isObjectLiteralExpression(value) ? value : undefined;
}

/** 写死的属性名；展开、算出来的名字返回 undefined */
const nameOf = (p: ts.ObjectLiteralElementLike) =>
  p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;

function registeredKeys(source: ts.SourceFile, call: ts.CallExpression, arg: ts.Expression | undefined, what: string) {
  const obj = arg && objectOf(source, arg);
  const keys = obj?.properties.map(nameOf) ?? [];
  if (!obj || keys.some((k) => k === undefined))
    throw new Error(`${at(source, call)} 登记的${what}页面表认不出：pageRegistry.register 直接写对象，或写本文件里赋了对象的常量，键写死`);
  return keys.filter((k): k is string => k !== undefined);
}

const isRegisterCall = (n: ts.Node): n is ts.CallExpression =>
  ts.isCallExpression(n) &&
  ts.isPropertyAccessExpression(n.expression) &&
  ts.isIdentifier(n.expression.expression) &&
  n.expression.expression.text === 'pageRegistry' &&
  n.expression.name.text === 'register';

/** 一份登记文件登记的页面编号和记录链接种类；要正好调一次 pageRegistry.register */
export function routesOf(file: string, text = readFileSync(file, 'utf8')) {
  const source = parse(file, text);
  const calls: ts.CallExpression[] = [];
  const visit = (n: ts.Node) => {
    if (isRegisterCall(n)) calls.push(n);
    ts.forEachChild(n, visit);
  };
  visit(source);
  if (calls.length !== 1) throw new Error(`${file} 要正好调一次 pageRegistry.register，现在 ${calls.length} 次`);
  const [call] = calls;
  const [pagesArg, recordsArg] = call.arguments;
  return {
    file,
    pages: registeredKeys(source, call, pagesArg, '页面'),
    records: recordsArg ? registeredKeys(source, call, recordsArg, '记录链接') : [],
  };
}

/** 全部登记文件登记的页面和记录链接种类（登记写到别的共用文件里的，页面表生成时和真登记上的对不上而报错） */
export const pageRoutes = () => pageRoutesFiles().map((file) => routesOf(file));

/** 引入、转出时没换名（import { x as y } 换了名，后面的用法就认不出） */
const plainSpecifier = (node: ts.Node) => (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) && !node.propertyName;

/** 页面链接和登记用到的几样名字 */
const PAGE_NAMES = new Set(['pageHref', 'flowDocHref', 'pageRegistry', 'register', 'recordHref', 'recordLink']);
/** 出这几样的出口：基础共用层（页面引擎）和单据流转共用层（flowDocHref） */
const PAGE_EXITS = /(?:^|\/)(?:core|flow)\/shared(?:\/index(?:\.js)?)?$/;
/** 粗筛：文字里提到这几样，或整模块引入了出这几样的出口 */
const mentionsPageNames = (text: string) => /pageHref|flowDocHref|pageRegistry|import\s*\*\s*as/.test(text);

/** 文件里整模块引入（import * as x）出这几样的出口用的名字 */
function pageNamespaces(source: ts.SourceFile) {
  const names = new Set<string>();
  for (const s of source.statements.filter(ts.isImportDeclaration)) {
    const bindings = s.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings) && ts.isStringLiteral(s.moduleSpecifier) && PAGE_EXITS.test(s.moduleSpecifier.text))
      names.add(bindings.name.text);
  }
  return names;
}

/** 用下标取：字符串下标取这几样名字（x['pageHref']），或对整模块引入用算出来的下标（core[name]），都认不出 */
function indirectAccess(n: ts.Node, namespaces: Set<string>) {
  if (!ts.isElementAccessExpression(n)) return false;
  const key = n.argumentExpression;
  if (ts.isStringLiteralLike(key)) return PAGE_NAMES.has(key.text);
  return ts.isIdentifier(n.expression) && namespaces.has(n.expression.text);
}

/**
 * 一份代码里登记页面认不出、或登记在别处的写法：pageRegistry 只许不换名地引入转出、写成 pageRegistry.<成员>；
 * .register 只许在 shared/page-routes.ts 里直接调用。换名引入、解构、当值传、经整个模块对象取（core.pageRegistry）、用下标取都算。
 */
export function registrationProblemsOf(file: string, text = readFileSync(file, 'utf8')): string[] {
  if (file === PAGE_ENGINE || !mentionsPageNames(text)) return [];
  const source = parse(file, text);
  const namespaces = pageNamespaces(source);
  const found: string[] = [];
  const visit = (n: ts.Node) => {
    if (indirectAccess(n, namespaces)) found.push(`${at(source, n)} 用下标取页面引擎的东西，认不出登没登记页面：写成 pageRegistry.<成员>`);
    if (ts.isIdentifier(n) && n.text === 'pageRegistry' && !plainSpecifier(n.parent)) {
      const access = ts.isPropertyAccessExpression(n.parent) && n.parent.expression === n ? n.parent : undefined;
      const register = access?.name.text === 'register';
      const directCall = !!access && ts.isCallExpression(access.parent) && access.parent.expression === access;
      if (!access) found.push(`${at(source, n)} pageRegistry 换名、解构或当值用了，认不出登没登记页面：不换名，写成 pageRegistry.<成员>`);
      else if (register && !(isPageRoutesFile(file) && directCall))
        found.push(`${at(source, n)} 页面只在所属模块的 shared/page-routes.ts 里直接调 pageRegistry.register 登记`);
    }
    ts.forEachChild(n, visit);
  };
  visit(source);
  return found;
}

/** 全站代码里登记页面认不出、或登记在 shared/page-routes.ts 以外的地方：page-links.test.ts 查 */
export const strayPageRegistrations = (code = all) => code.flatMap((f) => registrationProblemsOf(f));

/** 归档参数：没传、写死 true、传变量 */
export type ArchivedArg = 'none' | 'fixed' | 'variable';

/** 递出页面链接的一次调用：pageHref 写明页面和参数；flowDocHref、记录链接写明种类（链接由页面表生成时真拼两次得出） */
export type PageLinkCall =
  | { file: string; via: 'pageHref'; page?: string; params: string[]; unclear?: string }
  | { file: string; via: 'flowDocHref' | 'recordHref' | 'recordLink'; kind?: string; archived: ArchivedArg; unclear?: string };

/** 写死的字符串（含 a ? 'x' : 'y' 两头都写死的，取两个） */
function literals(e: ts.Expression | undefined): string[] | undefined {
  if (!e) return undefined;
  const x = unwrap(e);
  if (ts.isStringLiteralLike(x)) return [x.text];
  if (!ts.isConditionalExpression(x)) return undefined;
  const [a, b] = [literals(x.whenTrue), literals(x.whenFalse)];
  return a && b ? [...a, ...b] : undefined;
}

/** pageHref 第二个参数里的参数：写死的值记成 名字=值（true 记 1），变量只记名字；展开、算出来的名字、不是对象的算不定 */
function hrefParams(e: ts.Expression | undefined): { params: string[]; unclear: boolean } {
  if (!e) return { params: [], unclear: false };
  const x = unwrap(e);
  if (ts.isIdentifier(x) && x.text === 'undefined') return { params: [], unclear: false };
  if (ts.isConditionalExpression(x)) {
    const [a, b] = [hrefParams(x.whenTrue), hrefParams(x.whenFalse)];
    return { params: [...a.params, ...b.params], unclear: a.unclear || b.unclear };
  }
  if (!ts.isObjectLiteralExpression(x)) return { params: [], unclear: true };
  const params: string[] = [];
  let unclear = false;
  for (const p of x.properties) {
    const name = nameOf(p);
    if (name === undefined || !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p))) unclear = true;
    else if (ts.isShorthandPropertyAssignment(p)) params.push(name);
    else if (p.initializer.kind === ts.SyntaxKind.FalseKeyword) continue;
    else if (p.initializer.kind === ts.SyntaxKind.TrueKeyword) params.push(name + '=1');
    else if (ts.isStringLiteralLike(p.initializer) || ts.isNumericLiteral(p.initializer)) params.push(name + '=' + p.initializer.text);
    else params.push(name);
  }
  return { params, unclear };
}

const LINK_FUNCTIONS = new Set(['pageHref', 'flowDocHref']);
const RECORD_METHODS = new Set(['recordHref', 'recordLink']);

/** 这个名字出现在认得的位置：被直接调用、不换名地引入或转出；pageRegistry 只认 .recordHref(…)、.recordLink(…) */
function knownUse(id: ts.Identifier) {
  const parent = id.parent;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return plainSpecifier(parent);
  if (id.text !== 'pageRegistry') return ts.isCallExpression(parent) && parent.expression === id;
  return (
    ts.isPropertyAccessExpression(parent) &&
    parent.expression === id &&
    RECORD_METHODS.has(parent.name.text) &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.expression === parent
  );
}

/** 调用的是哪一样：pageHref、flowDocHref、pageRegistry.recordHref / recordLink，别的返回 undefined */
function viaOf(callee: ts.Expression): PageLinkCall['via'] | undefined {
  if (ts.isIdentifier(callee)) return callee.text === 'pageHref' || callee.text === 'flowDocHref' ? callee.text : undefined;
  if (!ts.isPropertyAccessExpression(callee) || !ts.isIdentifier(callee.expression) || callee.expression.text !== 'pageRegistry') return undefined;
  const name = callee.name.text;
  return name === 'recordHref' || name === 'recordLink' ? name : undefined;
}

/** flowDocHref 第三个参数：没传或写死 false/undefined 是没传，写死 true，别的是变量 */
function archivedArg(e: ts.Expression | undefined): ArchivedArg {
  const x = e && unwrap(e);
  if (!x || x.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(x) && x.text === 'undefined')) return 'none';
  return x.kind === ts.SyntaxKind.TrueKeyword ? 'fixed' : 'variable';
}

/** 一次调用落成几条：页面或种类写成 a ? 'x' : 'y' 的各记一条，是变量的记一条不定 */
function callsOf(file: string, source: ts.SourceFile, call: ts.CallExpression): PageLinkCall[] {
  const via = viaOf(call.expression);
  if (!via) return [];
  const [first, second, third] = call.arguments;
  const unclear = flat(source, call);
  const targets = literals(first);
  if (via === 'pageHref') {
    const { params, unclear: dynamic } = hrefParams(second);
    if (!targets) return [{ file, via, params, unclear }];
    return targets.map((page) => ({ file, via, page, params, ...(dynamic ? { unclear } : {}) }));
  }
  const archived = via !== 'flowDocHref' ? 'none' : archivedArg(third);
  if (!targets) return [{ file, via, archived, unclear }];
  return targets.map((kind) => ({ file, via, kind, archived }));
}

/** 一份源码里递出页面链接的调用 */
export function linkCallsOf(file: string, text = readFileSync(file, 'utf8')): PageLinkCall[] {
  if (!mentionsPageNames(text)) return [];
  const source = parse(file, text);
  const namespaces = pageNamespaces(source);
  const found: PageLinkCall[] = [];
  const visit = (n: ts.Node) => {
    if (indirectAccess(n, namespaces)) throw new Error(`${at(source, n)} 用下标取页面链接的函数，页面表扫不出递出哪些页面：直接调用它`);
    if (ts.isIdentifier(n) && (LINK_FUNCTIONS.has(n.text) || n.text === 'pageRegistry') && !knownUse(n))
      throw new Error(`${at(source, n)} 把 ${n.text} 当值用，页面表扫不出递出哪些页面：直接调用它`);
    if (ts.isCallExpression(n)) found.push(...callsOf(file, source, n));
    ts.forEachChild(n, visit);
  };
  visit(source);
  return found;
}

/** 服务端和共用层（页面登记文件和页面引擎本身除外）递出页面链接的全部调用 */
export const serverLinkCalls = () =>
  all
    .filter((f) => (isServerPath(f) || isSharedPath(f)) && f !== PAGE_ENGINE && !isPageRoutesFile(f))
    .sort()
    .flatMap((f) => linkCallsOf(f));
