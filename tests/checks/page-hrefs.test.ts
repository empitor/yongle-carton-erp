import { isWebPath } from './module-refs.js';
import '../../shared/business-pages/index.js';
/**
 * 页面地址一本册子（modules/core/shared/pages.ts）：
 * 1) 全站代码（server/、shared/、src/、modules/ 含各模块服务端）里 `#页面`、`#页面?参数`、未登记 `#slug`、模板或拼接出的页面地址只许出现在
 *    modules/core/shared/pages.ts，别处一律调 pageHref / flowDocHref / 记录链接 / withPageQuery / withPageTab（跳过测试文件与文档）；
 *    拼好的链接后面也不许再接 ?参数、&参数（服务端递给前端的链接因此只带页面登记表里的参数，见 docs/生成/页面表.md）；
 * 2) 地址参数只用 pageParams 读：别处不许手工读（hashParams、split('?')[1]、URLSearchParams(location.hash…)）；
 * 3) 核对 pageHref、pageParams、withPageQuery、withPageTab、flowDocHref、isPageHref、pageIdOf、分组与短名的行为。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import ts from 'typescript';
import '../../modules/accounts/shared/index.js';
import '../../modules/ai/shared/index.js';
import '../../modules/import/shared/index.js';
import '../../modules/inbox/shared/index.js';
import '../../modules/system/shared/index.js';
import { isFinancePage } from '../../modules/finance/shared/index.js';
import { flowDocHref, isFlowKind } from '../../modules/flow/shared/index.js';
import { isPageHref, isPageId, pageHref, pageIdOf, pageParams, pages } from '../../modules/core/shared/index.js';
import { pageKit } from '../../modules/core/web/index.js';
import { withPageQuery } from '../../modules/assistant/server/page-navigation.js';
import { files, isCode } from './module-refs.js';

const { pageShortTitle, pageTitle, pagesInGroup, withPageTab } = pageKit;

const PAGES_FILE = 'modules/core/shared/pages.ts';
const sortedIds = Object.keys(pages).filter(isPageId).sort((a, b) => b.length - a.length);
const pageAlternation = sortedIds.join('|');
/** `#页面` 或 `#页面?参数`（如 #orders、#orders?order=、#finance-ar?tab=soon） */
const hashPageLiteral = new RegExp(`(?:^|[^a-z0-9_#-])#(?:${pageAlternation})(?=$|[?&=])`);
/** 任何 `#xxx?` 形态（未登记的旧页面链接也一并拦下） */
const anyHashQuery = /^#[a-z][a-z0-9-]*\?/;
/** 裸 `#slug`（未登记的过期页面如 #obsolete；排除 #fff / #ff00aa 这类颜色值） */
const bareHashSlug = /^#[a-z][a-z0-9-]*$/;
const hexColor = /^#[0-9a-f]{3,8}$/;
/** 不带 `#` 的页面查询串开头（防止用 `'#' + 'orders?order='` 绕过） */
const barePageQuery = new RegExp(`^(?:${pageAlternation})\\?`);
/** 模板或 `+` 拼接出的动态哈希地址（如 `#${page}?q=${q}`、'#' + 'orders' + '?order=' + id） */
const dynamicHashPattern = /^#(?:\$\{\}|[a-z][a-z0-9-]*)(?:$|\?)/;
/** 粗筛：全文没出现 `#` 或 `<页面>?` 就跳过语法树解析，保持快测 */
const mayContainPageHref = new RegExp(`#|(?:${pageAlternation})\\?`);

const isPageHrefLiteral = (value: string) =>
  hashPageLiteral.test(value) ||
  anyHashQuery.test(value) ||
  barePageQuery.test(value) ||
  (bareHashSlug.test(value) && !hexColor.test(value));

/** 把左结合的 `+` 拼接链展平为骨架串（静态字面原样、动态表达式记为 `${}`） */
function plusSkeleton(node: ts.BinaryExpression): string {
  const parts: string[] = [];
  const collect = (expr: ts.Expression) => {
    if (ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      collect(expr.left);
      collect(expr.right);
    } else if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      parts.push(expr.text);
    } else {
      parts.push('${}');
    }
  };
  collect(node);
  return parts.join('');
}

/** 扫描一个代码文件的字面量、模板和 `+` 拼接链（跳过注释），找出手写的页面链接 */
function literalViolations(file: string, text: string = readFileSync(file, 'utf8')): string[] {
  if (file === PAGES_FILE || !mayContainPageHref.test(text)) return [];
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const found: string[] = [];
  const report = (node: ts.Node, snippet: string) => {
    const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
    found.push(`${file}:${line} 出现手写页面链接 ${JSON.stringify(snippet)}：改用 modules/core/shared/pages.ts 的 pageHref 或 flowDocHref`);
  };
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      if (isPageHrefLiteral(node.text)) report(node, node.text);
    } else if (ts.isTemplateExpression(node)) {
      const skeleton = node.head.text + node.templateSpans.map((s) => '${}' + s.literal.text).join('');
      if (dynamicHashPattern.test(skeleton) || isPageHrefLiteral(node.head.text)) report(node, skeleton);
      for (const span of node.templateSpans) {
        if (isPageHrefLiteral(span.literal.text)) report(span.literal, span.literal.text);
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
      !(ts.isBinaryExpression(node.parent) && node.parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
    ) {
      const skeleton = plusSkeleton(node);
      if (dynamicHashPattern.test(skeleton) && skeleton !== '#${}') report(node, skeleton);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

/** 在 pageHref 等拼好的链接后面再接 ?参数、&参数（服务端递给前端的链接也一样），参数就绕过了页面登记表 */
const APPENDED_SAMPLES = [
  "const a = pageHref('orders') + '?order=' + id;",
  "const b = flowDocHref('task', id) + '&edit=1';",
  'const c = `${pageHref(\'warehouse\', { arrivals: true })}&doc=${id}`;',
  "const url = pageHref('orders');\nconst d = url + '?order=' + id;",
  "let href = flowDocHref('delivery', id);\nhref += '&export=1';",
  "const e = (pageRegistry.recordHref('task', id) ?? '') + '&edit=1';",
  "const f = pageRegistry.recordLink('task', id)!.href + '&edit=1';",
  "const g = withPageQuery(link, q).concat('&scope=all');",
  "const h = '打开 ' + pageHref('orders') + '?order=' + id;",
];

/** 拼页面链接的函数：结果就是一条页面链接（recordLink 的 .href 也是） */
const LINK_MAKERS = new Set(['pageHref', 'flowDocHref', 'withPageQuery', 'withPageTab', 'recordHref']);
/** 拼进去的这段以 ? 或 & 开头，就是在链接后面接参数 */
const startsQuery = (text: string) => /^[?&]/.test(text);

/** 链接后面再接 ?参数、&参数（+、+=、模板、concat 都算）：参数只经 pageHref 等按页面登记表拼 */
function appendedViolations(file: string, text: string = readFileSync(file, 'utf8')): string[] {
  if (file === PAGES_FILE || !/pageHref|flowDocHref|withPageQuery|withPageTab|recordHref|recordLink/.test(text)) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const links = new Set<string>();
  const calleeName = (e: ts.Expression) => (ts.isIdentifier(e) ? e.text : ts.isPropertyAccessExpression(e) ? e.name.text : '');
  /** 这个表达式的值是（或末尾是）一条页面链接：拆开括号、as、!、??、||，拼接看最后一段 */
  const isLink = (node: ts.Expression): boolean => {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node)) return isLink(node.expression);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.BarBarToken].includes(node.operatorToken.kind))
      return isLink(node.left);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) return isLink(node.right);
    if (ts.isIdentifier(node)) return links.has(node.text);
    if (ts.isCallExpression(node)) return LINK_MAKERS.has(calleeName(node.expression));
    return (
      ts.isPropertyAccessExpression(node) &&
      node.name.text === 'href' &&
      isNonNullCall(node.expression, 'recordLink')
    );
  };
  const isNonNullCall = (node: ts.Expression, name: string): boolean =>
    ts.isNonNullExpression(node) || ts.isParenthesizedExpression(node)
      ? isNonNullCall(node.expression, name)
      : ts.isCallExpression(node) && calleeName(node.expression) === name;
  const queryText = (node: ts.Expression) => ts.isStringLiteralLike(node) && startsQuery(node.text);
  const found: string[] = [];
  const report = (node: ts.Node) =>
    found.push(
      `${file}:${source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1} 在页面链接后面再接参数：` +
        '参数写进 pageHref 的参数对象（页面没登记这个参数就先在它的 shared/page-routes.ts 登记）',
    );
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isLink(node.initializer)) links.add(node.name.text);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken && isLink(node.left) && queryText(node.right)) report(node);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && isLink(node.left) && queryText(node.right)) report(node);
    if (ts.isTemplateExpression(node) && node.templateSpans.some((s) => isLink(s.expression) && startsQuery(s.literal.text))) report(node);
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'concat' &&
      isLink(node.expression.expression) &&
      node.arguments.some(queryText)
    )
      report(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test('回归：链接后面再接参数，原来的字面检查漏掉、现在拦下；拼 Markdown 链接、写说明不误报', () => {
  for (const code of APPENDED_SAMPLES) {
    assert.equal(literalViolations('server/虚构样例.ts', code).length, 0, '原来的字面检查：' + code);
    assert.equal(appendedViolations('server/虚构样例.ts', code).length, 1, code);
  }
  for (const code of [
    "const md = '[订单](' + pageHref('orders', { order: id }) + ')';",
    "const say = '打开 ' + pageHref('orders') + ' 看看';",
    'const t = `详情：${flowDocHref(\'task\', id)}。`;',
    "const api = base + '?access_token=' + token;",
    "const url = pageHref('orders', { order: id, q });",
  ])
    assert.equal(appendedViolations('server/虚构样例.ts', code).length, 0, code);
});

test('页面链接后面不再接参数：服务端递给前端的、前端自己拼的都只经 pageHref 等按登记表拼', () => {
  const code = ['server', 'shared', 'src', 'modules'].flatMap((dir) => files(dir)).filter((file) => isCode(file) && !/^modules\/[^/]+\/tests\//.test(file));
  assert.deepEqual(code.flatMap((file) => appendedViolations(file)), []);
});

test('页面链接字面（#页面、#页面?参数、未登记 #slug 及拼接写法）只许出现在 modules/core/shared/pages.ts', () => {
  const dirs = ['server', 'shared', 'src', 'modules'];
  const found = dirs
    .flatMap((dir) => files(dir))
    .filter((file) => isCode(file) && !/^modules\/[^/]+\/tests\//.test(file))
    .flatMap((file) => literalViolations(file));
  assert.deepEqual(found, []);
});

/** 按行拦的老写法：hashParams()、xxx.split('?')[1] */
const manualParamRead = /\bhashParams\b|\.split\(\s*(['"`])\?\1\s*\)\s*\[\s*1\s*\]/;
/** 对页面地址串做切分、查找，就是在手工读参数 */
const stringCutters = new Set(['split', 'slice', 'substring', 'substr', 'indexOf', 'lastIndexOf', 'match', 'matchAll', 'search', 'replace', 'replaceAll']);
/** 按字眼查参数（includes('assistant=1')）：参数里带 ?、=、& 才算，startsWith('#') 这种查页面的不算 */
const wordCheckers = new Set(['includes', 'startsWith', 'endsWith']);
const looksLikeParam = (node: ts.Node | undefined) => !!node && ts.isStringLiteralLike(node) && /[?=&]/.test(node.text);
/** 只是换个写法、还是那串地址：decodeURIComponent(location.hash)、location.hash.trim() */
const passThroughCalls = new Set(['decodeURIComponent', 'decodeURI', 'String']);
const passThroughMethods = new Set(['trim', 'toLowerCase', 'toString']);
/** 前端里装着页面地址的变量名（App 传下来的 routeKey，各处的 hash、routeHash）；服务端的 hash 多是摘要，不算 */
const frontendHashNames = ['hash', 'routeKey', 'routeHash'];
/** location.hash、window.location.hash、document.location.hash */
const isLocationHash = (node: ts.Node) =>
  ts.isPropertyAccessExpression(node) &&
  node.name.text === 'hash' &&
  ((ts.isIdentifier(node.expression) && node.expression.text === 'location') ||
    (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'location'));

/**
 * 手工读地址参数：上面两种按行拦；语法树里再拦对页面地址（location.hash、从它取的变量、前端的 hash/routeKey/routeHash）
 * 做切分、查找（解构 split('?')、slice、indexOf……），以及把页面地址交给 new URLSearchParams。读参数只用 pageParams。
 */
function manualReadViolations(file: string, text: string = readFileSync(file, 'utf8')): string[] {
  if (file === PAGES_FILE) return [];
  const lines = new Set<number>();
  text.split(/\r?\n/).forEach((line, i) => manualParamRead.test(line) && lines.add(i + 1));
  const names = isWebPath(file) ? frontendHashNames : [];
  // 粗筛：没出现 location.hash 和这几个变量名就不解析语法树，保持快测
  if (!new RegExp(['location\\.hash', ...names.map((n) => `\\b${n}\\b`)].join('|')).test(text)) return report(file, lines);
  const kind = file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const aliases = new Set(names);
  /** 这个表达式的值就是页面地址：拆开括号、||、??、条件表达式和只换写法的调用再看 */
  const isHash = (node: ts.Node): boolean => {
    if (isLocationHash(node) || (ts.isIdentifier(node) && aliases.has(node.text))) return true;
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return isHash(node.expression);
    if (ts.isConditionalExpression(node)) return isHash(node.whenTrue) || isHash(node.whenFalse);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(node.operatorToken.kind))
      return isHash(node.left) || isHash(node.right);
    if (!ts.isCallExpression(node)) return false;
    const callee = node.expression;
    if (ts.isIdentifier(callee)) return passThroughCalls.has(callee.text) && node.arguments.some(isHash);
    return ts.isPropertyAccessExpression(callee) && passThroughMethods.has(callee.name.text) && isHash(callee.expression);
  };
  // 放进 URLSearchParams 的东西里出现页面地址就算；整串交给别的函数（pageParams、hashLaunch……）的参数不看
  const mentionsHash = (node: ts.Node): boolean => {
    if (isHash(node)) return true;
    if (!ts.isCallExpression(node)) return ts.forEachChild(node, mentionsHash) ?? false;
    return ts.isPropertyAccessExpression(node.expression) && mentionsHash(node.expression.expression);
  };
  const lineOf = (node: ts.Node) => source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && isHash(node.initializer))
      aliases.add(node.name.text);
    const method = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression : null;
    const cut =
      !!method &&
      isHash(method.expression) &&
      (stringCutters.has(method.name.text) ||
        (wordCheckers.has(method.name.text) && ts.isCallExpression(node) && looksLikeParam(node.arguments[0])));
    const parsed =
      ts.isNewExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'URLSearchParams' &&
      !!node.arguments?.some(mentionsHash);
    if (cut || parsed) lines.add(lineOf(node));
    ts.forEachChild(node, visit);
  };
  visit(source);
  return report(file, lines);
}
const report = (file: string, lines: Set<number>) =>
  [...lines].sort((a, b) => a - b).map((line) => `${file}:${line} 手工读地址参数：改用 modules/core/shared/pages.ts 的 pageParams（这串不是页面地址的话，变量别叫 hash、routeKey、routeHash）`);

test('地址参数只用 pageParams 读：server/、shared/、src/ 里不许再手工读（hashParams、split(\'?\')[1]、URLSearchParams(location.hash)）', () => {
  const code = ['server', 'shared', 'src', 'modules'].flatMap((dir) => files(dir)).filter((file) => isCode(file) && !/^modules\/[^/]+\/tests\//.test(file));
  assert.ok(code.length > 0, '一个代码文件都没扫到，检查失效');
  assert.deepEqual(code.flatMap((file) => manualReadViolations(file)), []);
});

test('手工读地址参数检查回归样例：各种手工读法都拦下，取路径（split(\'?\')[0]）不误报', () => {
  const sample = 'src/虚构样例.ts';
  for (const code of [
    "const id = hashParams().get('doc');",
    "const p = new URLSearchParams(hash.split('?')[1] || '');",
    'const p = new URLSearchParams(route.split("?")[1]);',
    'const p = new URLSearchParams(location.hash.split(`?`) [1]);',
    'const p = new URLSearchParams(location.hash.slice(1));',
    "const [base, query] = location.hash.split('?');",
    "const [, query] = routeKey.split('?');",
    'const p = new URLSearchParams(window.location.hash.slice(1));',
    "const hash = location.hash; const p = new URLSearchParams(hash.slice(hash.indexOf('?')));",
    "const current = window.location.hash;\nconst at = current.indexOf('?');",
    // 复审2：按字眼查参数；先 || ''、?? '' 存一份再切；包一层 decodeURIComponent 再交给 URLSearchParams
    "const fromAssistant = location.hash.includes('assistant=1');",
    "const channels = location.hash.endsWith('tab=channels');",
    "const h = window.location.hash || '';\nconst [, query] = h.split('?');",
    "const h = (location.hash ?? '').trim();\nconst at = h.indexOf('?');",
    "const h = ready ? location.hash : '';\nconst at = h.indexOf('?');",
    'const p = new URLSearchParams(decodeURIComponent(location.hash).slice(1));',
    'const p = new URLSearchParams(decodeURIComponent(location.hash));',
  ])
    assert.equal(manualReadViolations(sample, code).length, 1, code);
  for (const code of [
    "const path = url.split('?')[0];",
    "const q = pageParams('orders', location.hash).q;",
    // 拼请求地址（modules/core/web/call.ts）不是读页面地址
    "const [base, fixed] = path.split('?');",
    "if (pageIdOf(location.hash) === 'ai-import') location.hash = pageHref('ai-import');",
    "const page = location.hash.startsWith('#') ? 1 : 0;",
    "const orders = location.hash.startsWith('#orders');",
    // 读好的参数再交给 URLSearchParams（modules/flow/web/useFlowDesk.tsx）
    'const p = new URLSearchParams(Object.entries(launch ?? hashLaunch(location.hash)).flatMap(pair));',
  ])
    assert.equal(manualReadViolations(sample, code).length, 0, code);
});

test('页面链接检查回归样例：手写链接、过期页面、模板与拼接都拦下，颜色、注释、Markdown 标题与数字格式不误报', () => {
  const sample = 'src/虚构样例.tsx';
  for (const code of [
    "const a = '#orders';",
    "const b = '#orders?order=' + id;",
    'const c = `#warehouse?kind=finished&deliveries=1&doc=${id}`;',
    "const d = '#finance-ar?tab=soon';",
    "const e = '#old-page?x=1';",
    "const f = '#' + 'purchases?record=' + id;",
    "const g = '[打开](#orders?order=1)';",
    "const h = '#obsolete';",
    "const i = '#' + 'orders' + '?order=' + id;",
    'const j = `#${page}?q=${q}`;',
  ])
    assert.ok(literalViolations(sample, code).length >= 1, code);

  for (const code of [
    "// 注释里写 #orders?order=1 和 #obsolete 不算代码字面",
    "const color = '#fff';",
    "const hex = '#ff00aa';",
    "const heading = '## 订单';",
    "const fmt = '#,##0.00';",
    "const num = '#123';",
    "const label = '#' + id;",
    "const plain = 'orders';",
  ])
    assert.equal(literalViolations(sample, code).length, 0, code);

  assert.equal(literalViolations(PAGES_FILE, "export const x = '#orders?order=1';").length, 0);
});

test('pageHref 按登记表拼地址，忽略未登记参数、空值、false、非法正整数和空数组，并编码特殊字符', () => {
  assert.equal(pageHref('dashboard'), '#dashboard');
  assert.equal(pageHref('orders', {}), '#orders');
  assert.equal(pageHref('orders', { order: 12 }), '#orders?order=12');
  assert.equal(pageHref('orders', { create: true, customer: 3, products: [1, 2], n: 9 }), '#orders?create=1&customer=3&products=1,2&n=9');
  assert.equal(pageHref('orders', { create: false, order: 0, products: [], q: '' }), '#orders');
  assert.equal(pageHref('purchases', { businessStatus: '待订货' }), '#purchases?businessStatus=%E5%BE%85%E8%AE%A2%E8%B4%A7');
  assert.equal(pageHref('warehouse', { deliveries: true, kind: 'finished' }), '#warehouse?deliveries=1&kind=finished');
  assert.equal(pageHref('ai-settings', { tab: 'tools' }), '#ai-settings?tab=tools');

  // 通过变量或对象展开绕过对象字面量检查时，未登记的键也不能出现在输出地址里
  const extra = { order: 42, id: 77 };
  assert.equal(pageHref('orders', extra), '#orders?order=42');
  assert.equal(pageHref('orders', { ...extra }), '#orders?order=42');

  // 中文与 URL 特殊字符可完整往返
  const special = '中 +&#?=%';
  const encoded = pageHref('orders', { q: special });
  assert.equal(pageParams('orders', encoded).q, special);
});

test('pageParams 按登记表解析参数：守住安全整数边界、含问号查询值与未知页面前缀', () => {
  assert.deepEqual(pageParams('orders', '#orders?order=42&create=1&products=3,0,5,abc&scope=all&range=2&start=2026-04-01&end=bad'), {
    order: 42,
    create: true,
    customer: undefined,
    products: [3, 5],
    n: undefined,
    q: undefined,
    scope: 'all',
    archived: false,
    status: undefined,
    customerId: undefined,
    range: '2',
    start: '2026-04-01',
    end: undefined,
  });
  assert.equal(pageParams('orders', '#orders?order=9007199254740991').order, Number.MAX_SAFE_INTEGER);
  assert.equal(pageParams('orders', '#orders?order=9007199254740993').order, undefined, '超过安全整数上限时拒收');
  assert.deepEqual(pageParams('orders', '#orders?products=3,9007199254740993,5').products, [3, 5]);
  assert.equal(pageParams('orders', 'q=A?B&order=42').q, 'A?B');
  assert.equal(pageParams('orders', 'q=A?B&order=42').order, 42);
  assert.equal(pageParams('orders', 'unknown?order=7').order, undefined, '未知页面前缀不当作订单页参数');
  assert.equal(pageParams('orders', '#purchases?order=9').order, undefined, '别的页面地址不混用');
  assert.equal(pageParams('orders', '?order=7').order, 7);
  assert.equal(pageParams('orders', 'order=8').order, 8);
  assert.equal(pageParams('ai-settings', '#ai-settings?tab=templates&assistant=1').tab, 'templates');
  assert.equal(pageParams('ai-settings', '#ai-settings?tab=templates&assistant=1').assistant, true);
  assert.equal(pageParams('ai-settings', '#ai-settings?tab=unknown').tab, undefined);
});

test('withPageQuery 与 withPageTab 保留同页已登记参数并只更新目标参数', () => {
  assert.equal(withPageQuery('#ai-settings?tab=tools', '审批'), '#ai-settings?tab=tools&q=%E5%AE%A1%E6%89%B9');
  assert.equal(withPageQuery('#warehouse?kind=finished&deliveries=1', '纸箱'), '#warehouse?kind=finished&deliveries=1&q=%E7%BA%B8%E7%AE%B1');
  assert.equal(withPageTab('finance-ledger', '#finance-ledger?voucher=12&q=abc', 'books'), '#finance-ledger?tab=books&voucher=12&q=abc');
  assert.equal(withPageTab('finance-cash', '#finance-cash?cash=9&bogus=1', 'invoices'), '#finance-cash?tab=invoices&cash=9');
});

test('flowDocHref 生成四类单据地址，与 isPageHref、pageIdOf、分组、短名和视图切换一致', () => {
  assert.equal(flowDocHref('delivery', 5), '#warehouse?kind=finished&deliveries=1&doc=5');
  assert.equal(flowDocHref('delivery', 5, true), '#warehouse?kind=finished&deliveries=1&doc=5&archived=1');
  assert.equal(flowDocHref('arrival', 6), '#warehouse?arrivals=1&doc=6');
  assert.equal(flowDocHref('task', 7), '#production?doc=7');
  assert.equal(flowDocHref('production', 8, true), '#production?view=production&doc=8&archived=1');
  assert.ok(isFlowKind('delivery') && isFlowKind('arrival') && !isFlowKind('order'));

  assert.equal(pageIdOf('#finance-ar?tab=soon'), 'finance-ar');
  assert.equal(pageIdOf('orders?order=1'), 'orders');
  assert.equal(pageIdOf('#missing'), null);
  assert.ok(isPageId('dashboard') && !isPageId('missing'));
  assert.ok(isFinancePage('finance-ar') && !isFinancePage('orders'));
  assert.deepEqual(pagesInGroup('财务'), Object.keys(pages).filter(isFinancePage));
  assert.equal(pageTitle('production'), '生产管理');
  assert.equal(pageShortTitle('production'), '生产');
  assert.equal(pageShortTitle('orders'), '订单');
  assert.ok(isPageHref('#orders?order=1') && !isPageHref('#unknown') && !isPageHref('https://example.com'));

});

// 编译期类型守卫（仅由 tsc 核对，不写恒成立的运行时断言）
void function compileTimePageHrefGuards() {
  // @ts-expect-error 未登记的页面编号不能通过编译
  pageHref('not-a-page');
  // @ts-expect-error orders 页面没有 inbox 参数（批 I 已移除）
  pageHref('orders', { inbox: 1 });
  // @ts-expect-error ai-settings 的 tab 只允许登记的页签
  pageHref('ai-settings', { tab: 'nope' });
  // @ts-expect-error order 必须是数字，不是字符串
  pageHref('orders', { order: '1' });
  // @ts-expect-error 财务页签拼错不能通过编译
  withPageTab('finance-cash', '#finance-cash', 'not-a-tab');
};
