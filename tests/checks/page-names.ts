// 页面引擎的三样名字（pageHref、flowDocHref、pageRegistry）在全站代码（module-refs.ts 的 all，含前端）里只许写在认得的位置。
// 判定方向是“不在放行名单里就报写法认不出”，不列坏写法：值进文件只有第 1 步放行的一种写法，进来后只能叫那个名字（第 2 步抓全部同名标识符），
// 每次出现只能落在第 2 步列的位置上，这些位置都不会把值交到别的名字、容器、文件手里。页面表（page-links.ts）从第 2 步认得的调用里取链接。
//
// 放行名单：
// - 带这三样的文件（CARRIERS）：定义处 ENGINE、FLOW_ROUTES，转出处 RELAYS。别的文件拿到这三样只能引这几份。
// - 第 1 步，引 CARRIERS 的写法只认：import { 名字 } from（这三样不换名，别的名字随意）；只为副作用的 import '…'；import type { … }；
//   RELAYS 里不换名的 export { 名字 } from。默认引入、import * as、export *、换名、import()、require、import x = require、类型里 import('…') 都报。
// - 第 2 步，每个叫这三样的标识符（已解码转义）只许是：从 CARRIERS 引入的 import 名；RELAYS 里不换名的 export 名；
//   pageHref(…)、flowDocHref(…) 被直接调用；定义处的函数声明名 / 引擎顶层的 pageRegistry 声明名；
//   pageRegistry.recordHref(…)、pageRegistry.recordLink(…)；登记文件里的 pageRegistry.params 和顶层整句 pageRegistry.register(…);。
//   同名的局部变量、参数、属性、typeof 也算，宁可报（让人换个名字）。
// - 第 3 步，登记文件和引擎里 pageHref、flowDocHref 的调用只许在 flowDocHref 的定义里、register(…) 的实参里；每个登记文件正好一次顶层 register。
//
// 靠别的检查兜着的：加载目标算不出的 import()、require 由 module-boundaries.test.ts 报；import x = require 本项目 tsc 报 TS1202（这里也报）。
// 取数用 refsOf（引了 CARRIERS 的文件都整份看），文字里出现这三样名字的也看；只为多看，不按文字丢文件。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { all, refsOf, resolve, scriptKind } from './module-refs.js';

export const PAGE_ENGINE = 'modules/core/shared/pages.ts';
const FLOW_ROUTES = 'modules/flow/shared/page-routes.ts';
/** 三样名字各在哪份文件定义 */
const DEFINED_IN: Readonly<Record<string, string>> = { pageHref: PAGE_ENGINE, pageRegistry: PAGE_ENGINE, flowDocHref: FLOW_ROUTES };
/** 许不换名转出这三样的文件。新加出口要在这里登记 */
const RELAYS = new Set(['modules/core/shared/index.ts', 'modules/flow/shared/flow-kinds.ts', 'modules/flow/shared/index.ts']);
/** 带这三样的文件：别的文件拿到它们只能靠引这几份 */
const CARRIERS = new Set([PAGE_ENGINE, FLOW_ROUTES, ...RELAYS]);
/** 各模块共用层的页面登记文件：一律叫 shared/page-routes.ts（web/pages.ts 是按需加载的页面入口，不是这个） */
export const isPageRoutesFile = (f: string) => /^modules\/[a-z]+(?:-[a-z]+)*\/shared\/page-routes\.ts$/.test(f);
const isGuarded = (name: string) => Object.hasOwn(DEFINED_IN, name);

/** 认得的一次调用：页面表从这里取链接，登记文件从这里数 register */
export type PageNameUse = { via: 'pageHref' | 'flowDocHref' | 'recordHref' | 'recordLink' | 'register'; call: ts.CallExpression };
type Verdict = PageNameUse | 'ok' | string;
const HOW = '：这三样只许写 import { 名字 } from 出口（不换名）';

/** 要不要整份解析：文字里提到这三样；引了 CARRIERS 而不是“点名引入且没点这三样”或只引类型；写了 import x = 的 */
function needsLook(file: string, text: string, fromDisk: boolean) {
  if (/pageHref|flowDocHref|pageRegistry|\bimport\s+[^\s={},]+\s*=/.test(text)) return true;
  return (fromDisk ? refsOf(file) : refsOf(file, text)).some(
    (r) => r.target !== null && CARRIERS.has(r.target) && !(r.how === 'import' && (r.typeOnly || (r.names && !r.names.some(isGuarded)))),
  );
}

/** 第 1 步：引 CARRIERS 的写法 */
function referenceProblems(file: string, sf: ts.SourceFile, at: (n: ts.Node) => string): string[] {
  const out: string[] = [];
  const carrier = (spec: ts.Node | undefined) => {
    const target = spec && ts.isStringLiteralLike(spec) ? resolve(file, spec.text) : null;
    return !!target && CARRIERS.has(target);
  };
  const guardedSpecifier = (el: ts.ImportSpecifier | ts.ExportSpecifier) =>
    isGuarded(el.name.text) || (!!el.propertyName && isGuarded(el.propertyName.text));
  const importProblems = (n: ts.ImportDeclaration) => {
    const clause = n.importClause;
    const bindings = clause?.namedBindings;
    if (clause?.name) out.push(at(n) + ' 默认引入页面引擎的出口，认不出' + HOW);
    if (bindings && ts.isNamespaceImport(bindings)) out.push(at(n) + ' 整模块引入（import * as）页面引擎的出口，认不出' + HOW);
    if (bindings && ts.isNamedImports(bindings))
      for (const el of bindings.elements.filter((e) => e.propertyName && guardedSpecifier(e)))
        out.push(at(el) + ' 换名引入 ' + el.getText(sf) + '，认不出' + HOW);
  };
  const exportProblems = (n: ts.ExportDeclaration) => {
    const clause = n.exportClause;
    if (!clause || !ts.isNamedExports(clause)) {
      out.push(at(n) + ' export * 把页面引擎的出口整个转出，认不出' + HOW);
      return;
    }
    for (const el of clause.elements.filter(guardedSpecifier)) {
      if (el.propertyName) out.push(at(el) + ' 换名转出 ' + el.getText(sf) + '，认不出' + HOW);
      else if (!RELAYS.has(file)) out.push(at(el) + ' 转出 ' + el.name.text + '：只有登记的出口（RELAYS）许转出，别的文件直接从出口引');
    }
  };
  const isLoad = (n: ts.CallExpression) =>
    n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require');
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n) && carrier(n.moduleSpecifier)) importProblems(n);
    else if (ts.isExportDeclaration(n) && carrier(n.moduleSpecifier)) exportProblems(n);
    else if (ts.isCallExpression(n) && isLoad(n) && carrier(n.arguments[0])) out.push(at(n) + ' 运行时加载（import()、require）页面引擎的出口，认不出' + HOW);
    else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && carrier(n.moduleReference.expression))
      out.push(at(n) + ' import = require 页面引擎的出口，认不出' + HOW);
    else if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && carrier(n.argument.literal))
      out.push(at(n) + " 类型里写 import('…') 引页面引擎的出口，认不出" + HOW);
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

/** pageRegistry.成员 的成员名，和整个是被调用时的那次调用 */
function memberOf(id: ts.Identifier) {
  const p = id.parent;
  const access = ts.isPropertyAccessExpression(p) && p.expression === id ? p : undefined;
  const call = access && ts.isCallExpression(access.parent) && access.parent.expression === access ? access.parent : undefined;
  return { member: access?.name.text, call };
}

/** pageRegistry 这个名字落的位置 */
function registryVerdict(file: string, id: ts.Identifier): Verdict {
  const p = id.parent;
  if (ts.isVariableDeclaration(p) && p.name === id && file === PAGE_ENGINE && ts.isSourceFile(p.parent.parent.parent)) return 'ok';
  const { member, call } = memberOf(id);
  if (call && (member === 'recordHref' || member === 'recordLink')) return { via: member, call };
  const routesFile = isPageRoutesFile(file);
  if (member === 'params' && routesFile) return 'ok';
  const topLevel = !!call && ts.isExpressionStatement(call.parent) && ts.isSourceFile(call.parent.parent);
  if (call && member === 'register' && routesFile && topLevel) return { via: 'register', call };
  if (member === 'register') return '页面只在所属模块的 shared/page-routes.ts 顶层整句直接调 pageRegistry.register(…) 登记';
  return 'pageRegistry 只许写 pageRegistry.recordHref(…)、pageRegistry.recordLink(…)（登记文件里另许 pageRegistry.register(…)、pageRegistry.params）';
}

/** 第 2 步：一个叫这三样的标识符落的位置；认得的调用交回它是哪一样 */
function verdict(file: string, id: ts.Identifier): Verdict {
  const p = id.parent;
  const name = id.text;
  if (ts.isImportSpecifier(p)) {
    const from = p.parent.parent.parent.moduleSpecifier;
    const target = ts.isStringLiteralLike(from) ? resolve(file, from.text) : null;
    return target && CARRIERS.has(target) ? 'ok' : name + ' 不是从页面引擎的出口引的：只从出口引（别的文件不许转出它）';
  }
  if (ts.isExportSpecifier(p)) return !p.propertyName && RELAYS.has(file) ? 'ok' : name + ' 只有登记的出口（RELAYS）许不换名转出';
  if (name === 'pageRegistry') return registryVerdict(file, id);
  if (ts.isCallExpression(p) && p.expression === id) return { via: name === 'pageHref' ? 'pageHref' : 'flowDocHref', call: p };
  if (ts.isFunctionDeclaration(p) && p.name === id && file === DEFINED_IN[name]) return 'ok';
  return name + ' 只许直接调用 ' + name + '(…)：别当值传、存成别的名字、放进对象、typeof、起同名的变量或属性';
}

/** 第 3 步：登记文件和引擎里不另拼链接，登记文件正好一次顶层 register */
function placeProblems(file: string, uses: PageNameUse[], at: (n: ts.Node) => string): string[] {
  if (!isPageRoutesFile(file) && file !== PAGE_ENGINE) return [];
  const registers = uses.filter((u) => u.via === 'register').map((u) => u.call);
  const inAllowed = (call: ts.Node) => {
    for (let p: ts.Node = call; p.parent; p = p.parent) {
      if (ts.isFunctionDeclaration(p) && p.name?.text === 'flowDocHref' && file === FLOW_ROUTES) return true;
      if (registers.some((r) => r === p)) return true;
    }
    return false;
  };
  const out = uses
    .filter((u) => (u.via === 'pageHref' || u.via === 'flowDocHref') && !inAllowed(u.call))
    .map((u) => at(u.call) + ' 登记文件里另拼链接，页面表扫不到：链接函数写到别的共用层文件，或登记成记录链接');
  if (isPageRoutesFile(file) && registers.length !== 1) out.push(file + ' 要正好在顶层调一次 pageRegistry.register，现在 ' + registers.length + ' 次');
  return out;
}

/** 一份文件的判定：问题，和认得的调用。不传 text 时读盘，引用吃 module-refs.ts 的缓存 */
export function judgePageNames(file: string, text?: string): { problems: string[]; uses: PageNameUse[] } {
  const content = text ?? readFileSync(file, 'utf8');
  if (!needsLook(file, content, text === undefined)) return { problems: [], uses: [] };
  const sf = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true, scriptKind(file));
  const at = (n: ts.Node) => file + ':' + (sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1);
  const problems = referenceProblems(file, sf, at);
  const uses: PageNameUse[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && isGuarded(n.text)) {
      const v = verdict(file, n);
      if (typeof v !== 'string') uses.push(v);
      else if (v !== 'ok') problems.push(at(n) + ' 写法认不出：' + v);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return { problems: [...problems, ...placeProblems(file, uses, at)], uses };
}

/** 全站代码按放行名单认不出的写法：page-links.test.ts 查 */
export const pageNameProblems = (code: readonly string[] = all) => code.flatMap((f) => judgePageNames(f).problems);
