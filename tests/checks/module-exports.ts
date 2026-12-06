// 出口表的判定（检查名 exports）：每个模块对外导出哪些名字、各被谁用，全部从代码里算，不手写“给谁用”的清单。
// 用它的：module-exports.test.ts（和基线比）、scripts/docs-gen/export-doc.ts（生成 docs/生成/出口表.md）。
// - 拦什么：出口里别的模块、脚本、测试都没用的名字；一个模块的出口个数变多。
// - 为什么：重写一个模块要守住的就是它的出口，出口只放真有人用的，越少越容易换掉里面。
// - 被拦了先想什么办法：没人用的从出口里删掉（模块自己的文件直接引来源文件）；个数变多的先看能不能用已有的名字、
//   把几个只给一家用的合成一个。
// - 例外登记在哪：没有例外清单。现在就有的记在 module-baseline/exports.json，只许变小；用户批准抬高的一家上限登记在
//   module-baseline/export-registrations.json 的 approvedRaises（写用户原话），合进主线后报过期、删掉。
// 出口文件是别的模块能引的那几个：各目录的 index.ts 和按需加载的入口。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { z } from 'zod';
import type { ApprovedRaise, ExportMigration, Violation } from './module-baseline.js';
import { isEntry, isLazyEntry, modules, ownerModule } from './module-map.js';
import { all, inModules, isModuleTestPath, pathLikeSegments, refsOf, resolve, scriptKind, testFiles, tools } from './module-refs.js';

/**
 * 本批相对 main 拆并或跨模块搬迁出口的精确迁移表（docs/架构/模块规则.md，数据在 module-baseline/export-registrations.json）：
 * 仅在主线（main、origin/main 各算一遍）精确匹配 from 时换算为 to 并逐模块严卡，合进后自动失活，不长期放宽单模块棘轮。
 * 共用-业务按目录拆成共用-删除归档、共用-客户产品订单、共用-采购库存、共用-单据流转、共用-业务总览（279 → 3 + 78 + 88 + 102 + 8，
 *   个数不变）：只对 origin/main 还生效。和两条主线都对不上的（收件箱拆出、前端按模块拆等）删掉。
 * 助手工具归属第 1 步：基础出口加工具写法 toolKit（132 → 133）；助手附件的名字从共用-基础搬回助手，只有页面用的收哪些类型
 *   进助手前端、另五个进共用-助手（67 → 72，名字不合并）；共用-基础另去掉附件校验结果的形状和出纳能用哪些助手工具的判断
 *   （main 144、origin/main 149 → 136，只变小不登记）。基础、共用-助手并进第 4 步那条（和那一步的增减一起算）。
 * 助手工具归属第 3 步（各业务模块交给助手的工具搬回模块，经插座给）：单据流转加 flowForAssistant（8 → 9）；
 *   客户产品订单加 salesForFlow、salesForAssistant、salesForImport，去掉只剩测试在用的 trackedOrder（23 → 25）；
 *   收件箱加 inboxForAssistant（7 → 8）；采购库存把
 *   orderIdsOfProducts、readBatchSchedule 并进 operationsForFlow（17 → 15）；单据导出加 documentsForAssistant，去掉
 *   listExports 和只剩测试在用的 BusinessDocuments、DocumentTemplateSettings（9 → 7）。合计 64 → 64；和第 1 步模块不重，
 *   分两条各算合计。同一步业务总览（6 → 3）、系统资料（11 → 6）、识别导入（加 importForAssistant，去掉只剩本模块用的
 *   matchDraft、reuseBatchProducts、formatZodIssues、resolveImportCustomer，12 → 9）只变小，不用登记。
 *   第 4 步并进这条：单据流转加 flowForAdmin（→ 10）；客户产品订单加 salesForAdmin，unassignedProducts、changeOrderStatus
 *   并进插座（→ 24）；采购库存加 operationsForAdmin、negativeStock 和 stockIdsOfParty 并进插座（→ 14）。合计 64 → 63。
 * 助手工具归属第 4 步（记录和本机数据管理的工具搬进数据管理，数据管理、业务总览只变小）：删除归档加 lifecycleForAdmin
 *   （9 → 10）、记录模块对照从共用-助手（67 → 64）搬到共用-管理（只出 modulePages，15 → 16）。连同第 1 步的基础合计 223 → 223。
 * 共用层只放两端都用的：日期筛选的预设范围 presetRange 只有页面用，从共用-基础搬进前端-基础（119 → 120）。前端-基础在
 *   origin/main 上是 120，这条只对 main 生效，所以别的只有页面用的按职责合进已有的名字：页面登记读法（标题、分组、页签地址
 *   和类型）合成 pageKit，金额写法（币种、单价、成本、税率步长、金额待定写法 amountText）合成 moneyKit，NoticeDetail、
 *   RowKey 由用的一方自己取，个数照样 120。共用-基础同时搬走改价补丁的判断 priceEdit（进客户产品订单服务端），只有服务端用的
 *   几样进基础服务端出口，页面带搜索词的 withPageQuery 进助手服务端（136 → 117）。基础已在第 4 步那条里（只对 origin/main
 *   生效），每家只许进一条迁移，基础服务端照实不加个数：比名字的两档键合成 nameKeys、单位提示合成 unitMessages，限流的提示
 *   分钟数和记一笔的间隔并进 Throttle，PageSize 由系统资料从 pageWindow 取，腾出的位置给 financeOnlyApiAllowed（133 → 133）。
 *   合计 255 → 237。
 */
/**
 * 两份登记的数据在 module-baseline/export-registrations.json（检查配置，三家共用的挡板守着，改要用户同意）：
 * exportMigrations 是上面说的拆并迁移；approvedRaises 是用户批准抬高的出口上限（approved 写用户原话和日期），
 * 主线基线里这家还小于 to 时按 to 卡，每条主线都到了 to 就报过期、要删掉（docs/架构/模块规则.md）。
 * 现有的一条：前端-单据流转 4 → 6，前端 flowDocuments 按使用方拆成 flowWebForImport、flowWebForAdmin、flowWebForOverview。
 */
const registrations = z
  .object({
    exportMigrations: z.array(z.object({ from: z.record(z.string(), z.number()), to: z.record(z.string(), z.number()) }).strict()),
    approvedRaises: z.array(z.object({ module: z.string(), to: z.number().int().positive(), approved: z.string() }).strict()),
  })
  .strict()
  .parse(JSON.parse(readFileSync(new URL('./module-baseline/export-registrations.json', import.meta.url), 'utf8')));
export const exportMigrations: readonly ExportMigration[] = registrations.exportMigrations;
export const approvedRaises: readonly ApprovedRaise[] = registrations.approvedRaises;

export const TEST_USER = '测试';
export const SCRIPT_USER = '脚本';

export type ExportedName = { name: string; line: number; users: string[] };
export type Exit = { file: string; module: string; names: ExportedName[] };
/** 看不出用了哪些名字（或展不开 export *）的一处：file 是写引用的文件，target 是被引的出口 */
export type Unclear = { file: string; line: number; target: string; code: string };
export type ExportFacts = { exits: Exit[]; unclear: Unclear[] };
/** files：出口文件和可能引它们的全部文件；read 取文件内容（样例喂虚构的内容） */
export type ExportInput = { files: string[]; read: (f: string) => string; source?: (f: string) => ts.SourceFile };

/**
 * 出口：各目录的 index.ts 和按需加载的入口。modules/core/shared/pages.ts 这种 isEntry 也认的（module-boundaries 照样查它转出什么、
 * 有没有人用），别的模块是经 modules/core/shared/index.ts 拿它的内容，不算出口；算进来它的名字会全报“没人用”
 */
export const isExit = (f: string) => isEntry(f) && (f.endsWith('/index.ts') || isLazyEntry(f));

const parse = (f: string, text: string) => ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, scriptKind(f));
const lineOf = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
const brief = (text: string) => text.split(/\r?\n/)[0].trim().slice(0, 80);
const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// ---- 一个出口文件导出哪些名字 ----

const bound = (name: ts.BindingName): string[] =>
  ts.isIdentifier(name) ? [name.text] : name.elements.flatMap((e) => (ts.isBindingElement(e) ? bound(e.name) : []));

/** 带 export 的声明导出的名字 */
function declared(n: ts.Statement): [string, ts.Node][] {
  const modifiers = ts.canHaveModifiers(n) ? (ts.getModifiers(n) ?? []) : [];
  if (!modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) return [];
  if (modifiers.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) return [['default', n]];
  if (ts.isVariableStatement(n))
    return n.declarationList.declarations.flatMap((d) => bound(d.name).map((name): [string, ts.Node] => [name, d]));
  const named =
    ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) ||
    ts.isEnumDeclaration(n) || ts.isModuleDeclaration(n) || ts.isImportEqualsDeclaration(n);
  return named && n.name && ts.isIdentifier(n.name) ? [[n.name.text, n]] : [];
}

/** 一条语句自己写出名字的导出（export * 不在这里）；module-sockets-names.ts 顺着它找名字的声明 */
export function ownNames(n: ts.Statement): [string, ts.Node][] {
  if (ts.isExportAssignment(n)) return [[n.isExportEquals ? 'export=' : 'default', n]];
  if (!ts.isExportDeclaration(n)) return declared(n);
  const clause = n.exportClause;
  if (!clause) return [];
  if (ts.isNamespaceExport(clause)) return [[clause.name.text, clause]];
  return clause.elements.map((e): [string, ts.Node] => [e.name.text, e]);
}

type Reading = { read: ExportInput['read']; source?: ExportInput['source']; unclear: Unclear[]; seen: Set<string> };

/** export * from 带来的名字（行号记这一句）；目标不是项目文件的展不开，记进 unclear */
function starNames(file: string, n: ts.ExportDeclaration, reading: Reading): [string, number][] {
  const spec = n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '';
  const target = spec.startsWith('.') ? resolve(file, spec) : null;
  if (!target) {
    reading.unclear.push({ file, line: lineOf(n), target: spec, code: brief(n.getText()) });
    return [];
  }
  if (reading.seen.has(target)) return [];
  const names = [...exportedNames(target, reading).keys()];
  return names.filter((name) => name !== 'default').map((name) => [name, lineOf(n)]);
}

/** 一个文件导出的全部名字 → 导出它的那一行；自己写出名字的盖过 export * 带来的 */
function exportedNames(file: string, reading: Reading): Map<string, number> {
  reading.seen.add(file);
  const source = reading.source?.(file) ?? parse(file, reading.read(file));
  const out = new Map<string, number>();
  for (const n of source.statements) for (const [name, at] of ownNames(n)) if (!out.has(name)) out.set(name, lineOf(at));
  for (const n of source.statements) {
    if (!ts.isExportDeclaration(n) || n.exportClause) continue;
    for (const [name, line] of starNames(file, n, reading)) if (!out.has(name)) out.set(name, line);
  }
  reading.seen.delete(file);
  return out;
}

// ---- 一处引用取了对方哪些名字 ----

/** export * from：对方的全部名字，except 里的没转出去（default，和这个文件自己写出名字盖掉的） */
type Star = { except: Set<string> };
type Name = string | Star;
/** names：认出来的名字；unclear：看不出取了什么的地方 */
type Taken = { names: Name[]; unclear: ts.Node[] };
const named = (...names: Name[]): Taken => ({ names, unclear: [] });
const unknown = (at: ts.Node): Taken => ({ names: [], unclear: [at] });
const merged = (list: Taken[]): Taken => ({ names: list.flatMap((t) => t.names), unclear: list.flatMap((t) => t.unclear) });

/** (typeof X)['名字'] 取的名字 */
function indexedType(type: ts.Node): Taken {
  let at = type;
  while (ts.isParenthesizedTypeNode(at.parent)) at = at.parent;
  const p = at.parent;
  if (ts.isIndexedAccessTypeNode(p) && ts.isLiteralTypeNode(p.indexType) && ts.isStringLiteral(p.indexType.literal))
    return named(p.indexType.literal.text);
  return unknown(p);
}

const checkers = new WeakMap<ts.SourceFile, ts.TypeChecker>();

/**
 * 只装这几个文件的类型程序，用来按 TypeScript 自己的规则认一个标识符指的是哪个绑定（同名遮蔽不会认错）。
 * 每个文件都按模块算，名字互不相通，几个文件合用一个和各建一个认出的一样
 */
function checkerOf(sources: readonly ts.SourceFile[]) {
  const byName = new Map(sources.map((s) => [s.fileName, s]));
  const host: ts.CompilerHost = {
    getSourceFile: (f, options) => {
      const source = byName.get(f);
      if (source && typeof options !== 'number') options.setExternalModuleIndicator?.(source);
      return source;
    },
    fileExists: (f) => byName.has(f),
    readFile: () => undefined,
    writeFile: () => undefined,
    getDefaultLibFileName: () => 'lib.d.ts',
    getCurrentDirectory: () => '',
    getCanonicalFileName: (f) => f,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
  };
  const options = { noLib: true, noResolve: true, allowJs: true, moduleDetection: ts.ModuleDetectionKind.Force };
  const checker = ts.createProgram([...byName.keys()], options, host).getTypeChecker();
  for (const source of sources) checkers.set(source, checker);
  return checker;
}

/** 要认很多文件时先合用一个类型程序（一个个建太慢），之后这些文件里的 symbolOf 都用它 */
export function shareChecker(sources: readonly ts.SourceFile[]) {
  const fresh = sources.filter((s) => !checkers.has(s));
  if (fresh.length) checkerOf(fresh);
}
/** 标识符读的是哪个绑定；{ x }、export { x } 写法要另问，不然拿到的是属性、导出本身（module-sockets-members.ts 认别名也用它） */
export function symbolOf(id: ts.Identifier) {
  const source = id.getSourceFile();
  const checker = checkers.get(source) ?? checkerOf([source]);
  const p = id.parent;
  if (ts.isShorthandPropertyAssignment(p)) return checker.getShorthandAssignmentValueSymbol(p);
  if (ts.isExportSpecifier(p)) return checker.getExportSpecifierLocalTargetSymbol(p);
  return checker.getSymbolAtLocation(id);
}

type Wrapper = ts.ParenthesizedExpression | ts.AsExpression | ts.NonNullExpression | ts.SatisfiesExpression | ts.TypeAssertion;
/** 包一层不改变值的写法：(x)、x as T、x!、x satisfies T、<T>x */
export const isWrapper = (n: ts.Node): n is Wrapper =>
  ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isSatisfiesExpression(n) ||
  ts.isTypeAssertionExpression(n);

/** 整个模块对象（import * as m、const m = await import()）的一处用法取了什么 */
function useOf(id: ts.Identifier): Taken {
  let at: ts.Node = id;
  while (isWrapper(at.parent)) at = at.parent;
  const p = at.parent;
  if (ts.isPropertyAccessExpression(p)) return named(p.name.text);
  if (ts.isQualifiedName(p)) return named(p.right.text);
  if (ts.isElementAccessExpression(p) && p.expression === at && ts.isStringLiteralLike(p.argumentExpression))
    return named(p.argumentExpression.text);
  if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.InKeyword && ts.isStringLiteralLike(p.left))
    return named(p.left.text);
  if (ts.isVariableDeclaration(p) && p.initializer === at && ts.isObjectBindingPattern(p.name)) return fromBinding(p.name, p);
  return ts.isTypeQueryNode(p) ? indexedType(p) : unknown(p);
}

/** 顺着绑定在 scope 里的每一处用法认名字 */
function followName(binding: ts.Identifier, scope: ts.Node): Taken {
  const own = symbolOf(binding);
  // 取不到绑定就没法分辨哪些用法是它的
  if (!own) return unknown(binding);
  const out: Taken[] = [];
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && n !== binding && n.text === binding.text && symbolOf(n) === own) out.push(useOf(n));
    ts.forEachChild(n, visit);
  };
  visit(scope);
  return merged(out);
}

/** const { a, b: c } = …、(m) => …：解构直接取名字（带 ...rest 的看不出），单个名字顺着用法认 */
function fromBinding(binding: ts.BindingName, scope: ts.Node): Taken {
  if (ts.isIdentifier(binding)) return followName(binding, scope);
  if (ts.isArrayBindingPattern(binding)) return unknown(binding);
  return merged(
    binding.elements.map((e) => {
      const key = e.propertyName ?? e.name;
      return !e.dotDotDotToken && (ts.isIdentifier(key) || ts.isStringLiteral(key)) ? named(key.text) : unknown(e);
    }),
  );
}

/** 变量声明所在的那一块 */
function scopeOf(n: ts.Node) {
  let at = n.parent;
  while (!ts.isBlock(at) && !ts.isSourceFile(at)) at = at.parent;
  return at;
}

/** import('x').then((m) => …) */
function fromThen(access: ts.PropertyAccessExpression): Taken {
  const call = access.parent;
  const callback = ts.isCallExpression(call) ? call.arguments[0] : undefined;
  if (!callback || !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))) return unknown(call);
  const first = callback.parameters[0];
  return first ? fromBinding(first.name, callback) : named();
}

/** Promise.all([import('a'), …]) 里的第 index 个：结果丢掉的什么都没取，数组解构的顺着对应那个认 */
function fromAll(array: ts.ArrayLiteralExpression, index: number): Taken {
  const call = array.parent;
  if (!ts.isCallExpression(call) || call.expression.getText() !== 'Promise.all') return unknown(array);
  const at = ts.isAwaitExpression(call.parent) ? call.parent : call;
  const p = at.parent;
  if (ts.isExpressionStatement(p)) return named();
  if (at === call || !ts.isVariableDeclaration(p) || !ts.isArrayBindingPattern(p.name)) return unknown(call);
  const element = p.name.elements[index];
  return element && ts.isBindingElement(element) ? fromBinding(element.name, scopeOf(p)) : named();
}

const isLazyCall = (n: ts.Node) => ts.isCallExpression(n) && /(^|\.)lazy$/.test(n.expression.getText());

/** import('x')、require('x') 的结果被怎么用；settled：拿到的已经是模块对象（await 过或 require） */
function fromLoad(call: ts.CallExpression): Taken {
  let at: ts.Expression = call;
  let settled = call.expression.kind !== ts.SyntaxKind.ImportKeyword;
  while (ts.isAwaitExpression(at.parent) || isWrapper(at.parent)) {
    settled ||= ts.isAwaitExpression(at.parent);
    at = at.parent;
  }
  const p = at.parent;
  // 结果丢掉的：只为加载时的登记
  if (ts.isExpressionStatement(p) || ts.isVoidExpression(p)) return named();
  if (ts.isPropertyAccessExpression(p) && p.name.text === 'then') return fromThen(p);
  if (ts.isPropertyAccessExpression(p) && settled) return named(p.name.text);
  if (ts.isElementAccessExpression(p) && settled && ts.isStringLiteralLike(p.argumentExpression))
    return named(p.argumentExpression.text);
  if (ts.isVariableDeclaration(p) && settled) return fromBinding(p.name, scopeOf(p));
  if (ts.isArrowFunction(p) && isLazyCall(p.parent)) return named('default');
  return ts.isArrayLiteralExpression(p) ? fromAll(p, p.elements.indexOf(at)) : unknown(p);
}

function fromImport(n: ts.ImportDeclaration): Taken {
  const clause = n.importClause;
  // import './x'：只为加载时的登记，一个名字都没取
  if (!clause) return named();
  const bindings = clause.namedBindings;
  const rest = !bindings
    ? named()
    : ts.isNamedImports(bindings)
      ? named(...bindings.elements.map((e) => (e.propertyName ?? e.name).text))
      : followName(bindings.name, n.getSourceFile());
  return merged([clause.name ? named('default') : named(), rest]);
}

/** export … from 是转手：转手的模块用了实际转出去的名字，具名的和 export * 一样算；export * as ns 看不出下游取哪些 */
function fromExport(n: ts.ExportDeclaration): Taken {
  const clause = n.exportClause;
  if (clause) return ts.isNamedExports(clause) ? named(...clause.elements.map((e) => (e.propertyName ?? e.name).text)) : unknown(n);
  const overridden = n.getSourceFile().statements.flatMap(ownNames).map(([name]) => name);
  return named({ except: new Set(['default', ...overridden]) });
}

function fromImportType(n: ts.ImportTypeNode): Taken {
  let qualifier = n.qualifier;
  if (!qualifier) return indexedType(n);
  while (ts.isQualifiedName(qualifier)) qualifier = qualifier.left;
  return named(qualifier.text);
}

/** 写明了目标的引用节点：目标写法和取名字的办法 */
function referenceAt(n: ts.Node): { spec: ts.Node | undefined; take: () => Taken } | null {
  if (ts.isImportDeclaration(n)) return { spec: n.moduleSpecifier, take: () => fromImport(n) };
  if (ts.isExportDeclaration(n)) return { spec: n.moduleSpecifier, take: () => fromExport(n) };
  if (ts.isImportTypeNode(n))
    return { spec: ts.isLiteralTypeNode(n.argument) ? n.argument.literal : undefined, take: () => fromImportType(n) };
  if (!ts.isCallExpression(n)) return null;
  const loads =
    n.expression.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(n.expression) && n.expression.text === 'require');
  return loads ? { spec: n.arguments[0], take: () => fromLoad(n) } : null;
}

/** forward：这一行对这个目标只有 export … from（转手，不是自己用） */
type Found = { line: number; target: string; taken: Taken; forward: boolean };

/**
 * 要解析的那一段：没有 import()、require、import.meta（MAY_COMPUTE），也没有要顺着用法认的 * as、要看整个文件自己导出
 * 哪些名字的 export * 时，引用只有顶层的 import、export { } from，取的名字都写在语句里，只解析到最后一句引用。
 * 截到 pathLikeSegments 的 end（真的相对路径都在它前面），路径可能写了转义的（escaped）不截。
 * 位置和行号从文件开头算，截掉后面不影响；有那几样的整份解析
 */
function referenceText(text: string) {
  if (MAY_COMPUTE.test(text) || /\*\s*as\b|export\s*\*/.test(text)) return text;
  const { escaped, end } = pathLikeSegments(text);
  return escaped ? text : text.slice(0, end);
}

/** 一个文件里写明目标的引用各取了什么，只看 wanted 的目标，按“行 + 目标”记（行号和 refsOf 的一样；同一行引同一个目标的合在一起） */
function takenIn(f: string, text: string, wanted: (target: string) => boolean) {
  const out = new Map<string, Found>();
  const visit = (n: ts.Node) => {
    const ref = referenceAt(n);
    const spec = ref?.spec && ts.isStringLiteralLike(ref.spec) ? ref.spec.text : '';
    const target = spec.startsWith('.') ? resolve(f, spec) : null;
    if (ref && target && wanted(target)) {
      const line = lineOf(n);
      const before = out.get(line + ' ' + target);
      const forward = (before?.forward ?? true) && ts.isExportDeclaration(n);
      out.set(line + ' ' + target, { line, target, taken: merged([before?.taken ?? named(), ref.take()]), forward });
    }
    ts.forEachChild(n, visit);
  };
  visit(parse(f, referenceText(text)));
  return out;
}

/** 入口自检遇到动态解构等写法，用出口表同一套办法取得静态可判定的名字。 */
export function namedModuleReads(file: string, text: string, targets: ReadonlySet<string>) {
  return [...takenIn(file, text, (target) => targets.has(target)).values()].flatMap(({ target, taken }) =>
    taken.names.flatMap((name) => typeof name === 'string' ? [{ target, name }] : []));
}

// ---- 合起来 ----

const userOf = (f: string) => {
  if (inModules(f)) return ownerModule(f).name;
  return f.startsWith('tests/') || isModuleTestPath(f) ? TEST_USER : SCRIPT_USER;
};
const userOrder = [...modules.map((m) => m.name), TEST_USER, SCRIPT_USER];

type Use = { target: string; line: number; names: Name[]; unclear: Unclear[]; forward: boolean };

/**
 * 目标可能不是直接写明的加载方式：有这些字样的文件再用 refsOf 过一遍（静态 import、export 的目标一定是字面量）。
 * import 后夹注释、名字写成转义（文字里有 \u）的也算
 * module-sockets 筛文件也用它：没有这些字样的文件，引用目标都写在字面量里
 */
export const MAY_COMPUTE = /\bimport\s*(?:\(|\/[/*])|\brequire\b|import\.meta|\\u/;

/** 一个文件对 wanted 的出口的每处引用 */
function usesBy(f: string, text: string, wanted: (target: string) => boolean): Use[] {
  const found = takenIn(f, text, wanted);
  const out = [...found.values()].map(({ target, line, taken, forward }) => {
    const unclear = taken.unclear.map((n) => ({ file: f, line: lineOf(n), target, code: brief(n.getText()) }));
    return { target, line, names: taken.names, unclear, forward };
  });
  if (!MAY_COMPUTE.test(text)) return out;
  const lines = text.split(/\r?\n/);
  // refsOf 认得、上面认不出写法的（目标是拼出来的、new URL）。path 是写着路径的文字，没有引用名字
  for (const { how, line, target } of refsOf(f, text)) {
    if (how === 'path' || !target || !wanted(target) || found.has(line + ' ' + target)) continue;
    out.push({ target, line, names: [], unclear: [{ file: f, line, target, code: brief(lines[line - 1]) }], forward: false });
  }
  return out;
}

/** 一处引用：file 第 line 行从出口 target 取了 names（export * 已按出口的名字展开）；forward：只是 export … from 转手 */
export type ExitUse = { file: string; line: number; target: string; names: string[]; forward: boolean };
/** 出口文件 → 它导出的名字 → 导出那一行 */
type ExitLines = Map<string, Map<string, number>>;

/** 出口文件各导出哪些名字；展不开的 export * 记进 unclear */
function linesOf(exits: string[], reading: Reading): ExitLines {
  return new Map(exits.map((e) => [e, exportedNames(e, reading)]));
}

/** files 里每个文件对 exits 里出口的引用各取了哪些名字；wanted(文件, 出口) 为假的不算（看不出取了什么的也只记 wanted 的） */
function usesOf({ files, read }: ExportInput, exits: ExitLines, wanted: (file: string, exit: string) => boolean) {
  const uses: ExitUse[] = [];
  const unclear: Unclear[] = [];
  for (const f of files) {
    for (const use of usesBy(f, read(f), (target) => exits.has(target) && wanted(f, target))) {
      unclear.push(...use.unclear);
      const names = exits.get(use.target) ?? new Map<string, number>();
      const expand = (n: Name) => (typeof n === 'string' ? [n] : [...names.keys()].filter((name) => !n.except.has(name)));
      uses.push({ file: f, line: use.line, target: use.target, names: [...new Set(use.names.flatMap(expand))], forward: use.forward });
    }
  }
  return { uses, unclear };
}

const byPlace = (a: Unclear, b: Unclear) => order(a.file, b.file) || a.line - b.line || order(a.target, b.target);

/**
 * 按文件的用法（module-sockets、module-shared-sides 用）：files 里每处对 exits（出口文件）的引用取了哪些名字，wanted(文件, 出口) 为假的不算；unclear 是
 * 看不出取了哪些名字的引用和展不开的 export *，不算进用了的名字；names 是 exits 各导出的名字（同 exitNames；给了 input.source 的出口按它解析好的读）
 */
export function exitUses(input: ExportInput, exits: string[], wanted: (file: string, exit: string) => boolean) {
  const reading: Reading = { read: input.read, source: input.source, unclear: [], seen: new Set() };
  const lines = linesOf(exits, reading);
  const found = usesOf(input, lines, wanted);
  return { uses: found.uses, unclear: [...reading.unclear, ...found.unclear].sort(byPlace), names: sortedNames(lines) };
}

/** 出口各导出哪些名字、各在哪一行，按名字排（module-sockets 找插座值、module-shared-sides 报名字用） */
const sortedNames = (lines: ExitLines): Map<string, [name: string, line: number][]> =>
  new Map([...lines].map(([exit, names]) => [exit, [...names].sort(([a], [b]) => order(a, b))]));
export const exitNames = (exits: string[], read: ExportInput['read']) => sortedNames(linesOf(exits, { read, unclear: [], seen: new Set() }));

export function exportFacts(input: ExportInput): ExportFacts {
  const reading: Reading = { read: input.read, unclear: [], seen: new Set() };
  const exitFiles = input.files.filter(isExit).sort(order);
  const lines = linesOf(exitFiles, reading);
  const moduleOfExit = new Map(exitFiles.map((file) => [file, ownerModule(file).name]));
  // 自己模块经出口引自己的不算对外用
  const { uses, unclear } = usesOf(input, lines, (f, exit) => moduleOfExit.get(exit) !== userOf(f));
  const users = new Map<string, Set<string>>();
  for (const use of uses) {
    const user = userOf(use.file);
    for (const name of use.names) users.set(use.target + ' ' + name, (users.get(use.target + ' ' + name) ?? new Set()).add(user));
  }
  return {
    exits: exitFiles.map((file) => ({
      file,
      module: moduleOfExit.get(file) ?? '',
      names: [...(lines.get(file) ?? [])]
        .sort(([a], [b]) => order(a, b))
        .map(([name, line]) => ({ name, line, users: userOrder.filter((u) => users.get(file + ' ' + name)?.has(u)) })),
    })),
    unclear: [...reading.unclear, ...unclear].sort(byPlace),
  };
}

/** 全项目：模块代码、脚本和根目录配置、测试 */
export const projectInput = (): ExportInput => ({
  files: [...all, ...tools, ...testFiles],
  read: (f) => readFileSync(f, 'utf8'),
});

/** 没人用的名字，一个一条 */
export const unusedExports = ({ exits }: ExportFacts): Violation[] =>
  exits.flatMap((e) =>
    e.names.filter((n) => !n.users.length).map((n) => ({ module: e.module, file: e.file, line: n.line, what: '没人用 ' + n.name })),
  );

/** 每个模块全部出口文件导出名字的总数 */
export function exportCounts({ exits }: ExportFacts): Record<string, number> {
  const out: Record<string, number> = {};
  for (const e of exits) out[e.module] = (out[e.module] ?? 0) + e.names.length;
  return out;
}
