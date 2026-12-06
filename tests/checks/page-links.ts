// 页面表（docs/生成/页面表.md）要的两样静态扫描，只解析语法树、不加载代码：
// 1) 各模块 shared/page-routes.ts 经 pageRegistry.register 登记了哪些页面编号、记录链接种类（页面编号归哪份文件、哪个模块）；
// 2) 服务端和共用层的源码经 pageHref、flowDocHref、pageRegistry.recordHref / recordLink 递出哪些页面、带哪些参数。
// 这三样名字只许写在认得的位置（放行名单和判定在 tests/checks/page-names.ts），链接从那里认得的调用里取；有认不出的写法直接报错。
// 页面或参数是变量的记“不定”（照原样写出那次调用）；登记的不是直接写的对象或本文件顶层只声明一次的常量也报错。
// 给 scripts/docs-gen/page-doc.ts 生成页面表；回归样例在 tests/checks/page-links.test.ts。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { all, files, isServerPath, isSharedPath } from './module-refs.js';
import { isPageRoutesFile, judgePageNames, PAGE_ENGINE, type PageNameUse } from './page-names.js';

export { isPageRoutesFile, PAGE_ENGINE };
export const pageRoutesFiles = () => files('modules').filter(isPageRoutesFile).sort();

const at = (source: ts.SourceFile, node: ts.Node) => `${source.fileName}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1}`;
/** 一次调用的原文，空白并成一个空格 */
const flat = (node: ts.Node) => node.getText().replace(/\s+/g, ' ');

function unwrap(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isAsExpression(x) || ts.isSatisfiesExpression(x) || ts.isParenthesizedExpression(x)) x = x.expression;
  return x;
}

/** 对象字面量，或本文件顶层语句里只声明一次的 const 名 = { … }（可套 as const、satisfies） */
function objectOf(source: ts.SourceFile, e: ts.Expression): ts.ObjectLiteralExpression | undefined {
  const x = unwrap(e);
  if (ts.isObjectLiteralExpression(x)) return x;
  if (!ts.isIdentifier(x)) return undefined;
  const declared: ts.Node[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isVariableDeclaration(n) || ts.isParameter(n) || ts.isFunctionDeclaration(n)) && n.name && ts.isIdentifier(n.name) && n.name.text === x.text)
      declared.push(n);
    ts.forEachChild(n, visit);
  };
  visit(source);
  const [only] = declared;
  if (declared.length !== 1 || !ts.isVariableDeclaration(only) || !only.initializer) return undefined;
  const list = only.parent;
  const topConst =
    ts.isVariableDeclarationList(list) &&
    (list.flags & ts.NodeFlags.Const) !== 0 &&
    ts.isVariableStatement(list.parent) &&
    ts.isSourceFile(list.parent.parent);
  const value = topConst ? unwrap(only.initializer) : undefined;
  return value && ts.isObjectLiteralExpression(value) ? value : undefined;
}

/** 写死的属性名；展开、算出来的名字返回 undefined */
const nameOf = (p: ts.ObjectLiteralElementLike) =>
  p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;

function registeredKeys(source: ts.SourceFile, call: ts.CallExpression, arg: ts.Expression | undefined, what: string) {
  const obj = arg && objectOf(source, arg);
  const keys = obj?.properties.map(nameOf) ?? [];
  if (!obj || keys.some((k) => k === undefined))
    throw new Error(`${at(source, call)} 登记的${what}页面表认不出：pageRegistry.register 直接写对象，或写本文件顶层只声明一次的 const 对象，键写死`);
  return keys.filter((k): k is string => k !== undefined);
}

/** 写法认不出就报错，不静默漏掉 */
function judged(file: string, text?: string) {
  const { problems, uses } = judgePageNames(file, text);
  if (problems.length) throw new Error(problems.join('\n'));
  return uses;
}

/** 一份登记文件登记的页面编号和记录链接种类；要正好在顶层调一次 pageRegistry.register */
export function routesOf(file: string, text = readFileSync(file, 'utf8')) {
  const calls = judged(file, text).filter((u) => u.via === 'register');
  if (calls.length !== 1) throw new Error(`${file} 要正好调一次 pageRegistry.register，现在 ${calls.length} 次`);
  const [{ call }] = calls;
  const source = call.getSourceFile();
  const [pagesArg, recordsArg] = call.arguments;
  return {
    file,
    pages: registeredKeys(source, call, pagesArg, '页面'),
    records: recordsArg ? registeredKeys(source, call, recordsArg, '记录链接') : [],
  };
}

/** 全部登记文件登记的页面和记录链接种类（登记写到别的共用文件里的，页面表生成时和真登记上的对不上而报错） */
export const pageRoutes = () => pageRoutesFiles().map((file) => routesOf(file));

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

/** flowDocHref 第三个参数：没传或写死 false/undefined 是没传，写死 true，别的是变量 */
function archivedArg(e: ts.Expression | undefined): ArchivedArg {
  const x = e && unwrap(e);
  if (!x || x.kind === ts.SyntaxKind.FalseKeyword || (ts.isIdentifier(x) && x.text === 'undefined')) return 'none';
  return x.kind === ts.SyntaxKind.TrueKeyword ? 'fixed' : 'variable';
}

/** 认得的一次调用落成几条：页面或种类写成 a ? 'x' : 'y' 的各记一条，是变量的记一条不定 */
function callsOf(file: string, { via, call }: PageNameUse): PageLinkCall[] {
  if (via === 'register') return [];
  const [first, second, third] = call.arguments;
  const unclear = flat(call);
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

/** 一份源码里递出页面链接的调用；写法认不出直接报错 */
export const linkCallsOf = (file: string, text?: string): PageLinkCall[] => judged(file, text).flatMap((use) => callsOf(file, use));

/** 服务端和共用层（页面登记文件和页面引擎本身除外）递出页面链接的全部调用 */
export const serverLinkCalls = () =>
  all
    .filter((f) => (isServerPath(f) || isSharedPath(f)) && f !== PAGE_ENGINE && !isPageRoutesFile(f))
    .sort()
    .flatMap((f) => linkCallsOf(f));
