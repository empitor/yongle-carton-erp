// 取引用的解析器：项目里有哪些文件、一个文件引用了哪些项目文件（模块表在 module-map.ts）。
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { posix } from 'node:path';
import ts from 'typescript';

/** 目录下的全部文件（跳过 node_modules），路径用正斜杠、从项目根目录写起 */
export const files = (dir: string): string[] =>
  existsSync(dir)
    ? readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory() ? (e.name === 'node_modules' ? [] : files(dir + '/' + e.name)) : [dir + '/' + e.name],
      )
    : [];
/** 源码：TypeScript 和 JavaScript 都算（modules/import/server/parse-worker.mjs 这类 .mjs 也是模块代码），类型声明不算 */
export const isCode = (f: string) => /\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/.test(f) && !/\.d\.[cm]?ts$/.test(f);
/** 模块代码：server、shared、src 下的全部源码 */
export const isModuleTestPath = (file: string) => /^modules\/[^/]+\/tests\//.test(file);
export const all = ['server', 'shared', 'src', 'modules'].flatMap(files)
  .filter((file) => isCode(file) && !isModuleTestPath(file));
export const testFiles = [...files('tests'), ...files('modules').filter(isModuleTestPath)].filter(isCode);
/** 工具：scripts/ 下的脚本和根目录的配置文件，不属于模块，但引用模块时也查 */
export const tools = [...files('scripts'), ...readdirSync('.').filter((f) => /\.config\.[cm]?[jt]s$/.test(f))].filter(isCode);
/** 能被引用到的项目文件（含样式、数据等非代码文件），解析引用时用 */
const projectFiles = new Set([
  ...['server', 'shared', 'src', 'scripts', 'tests', 'modules'].flatMap(files),
  ...readdirSync('.', { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name),
]);
export const inModules = (f: string) => /^(server|shared|src|modules)\//.test(f) && !isModuleTestPath(f);
export const isServerPath = (f: string) => /^(?:server\/|modules\/[^/]+\/(?:server|schema)\/)/.test(f);
export const isWebPath = (f: string) => /^(?:src\/|modules\/[^/]+\/web\/)/.test(f);
export const isSharedPath = (f: string) => /^(?:shared\/|modules\/[^/]+\/shared\/)/.test(f);
/** 引用写法里 ? 和后面的部分（Vite 的 ?no-inline、?url 这类）不是文件名，解析时去掉；引用里照原样记 */
const withoutQuery = (spec: string) => spec.replace(/\?.*$/, '');
/** 相对路径 → 项目里的文件（.js 写法对应 .ts 源文件，目录对应 index.ts）；找不到返回 null */
export const resolve = (from: string, spec: string) => {
  const raw = posix.normalize(posix.join(posix.dirname(from), withoutQuery(spec))).replace(/\/$/, '');
  const stem = raw.replace(/\.(js|mjs|cjs|jsx)$/, '');
  return (
    [raw, stem + '.ts', stem + '.tsx', stem + '.mts', stem + '.cts', raw + '.ts', raw + '.tsx', raw + '/index.ts', raw + '/index.tsx'].find((c) =>
      projectFiles.has(c),
    ) ?? null
  );
};

/**
 * 先筛用的路径：每种引号各切一遍，切出的每一段都可能是一个字符串的内容。没写反斜杠的字符串里不会有自己那种引号，
 * 它的内容一定是其中一段，所以 . 开头的段是真路径的超集（注释、正则、别的字符串里的引号只会多切出段，不会让真路径漏掉）。
 * end 是最靠后一个 . 开头的段的结束引号之后（没写反斜杠的相对路径都在它前面）。
 * 写了反斜杠的路径切不准：段以 . 开头又含反斜杠，或以“反斜杠 + 能转出点或续行的字符”开头，算 escaped，整份交给语法树
 * （模块检查的粗筛、取引用前的截短也用：escaped 的文件整份过一遍）。
 * 文字里有 \u 的也整份交给语法树：名字写成转义（\u0072equire）时，按文字找动态加载、找引用的正则认不出
 */
export function pathLikeSegments(text: string) {
  const paths = new Set<string>();
  let escaped = text.includes('\\u');
  let end = 0;
  for (const quote of ["'", '"', '`']) {
    const parts = text.split(quote);
    let at = parts[0].length + 1;
    for (let i = 1; i < parts.length; at += parts[i].length + 1, i++) {
      const part = parts[i];
      if (part.startsWith('.')) {
        end = Math.max(end, at + part.length + 1);
        if (part.includes('\\')) escaped = true;
        else if (!/[\r\n]/.test(part)) paths.add(part);
      } else if (/^\\[xu.0-7\r\n\u2028\u2029]/.test(part)) escaped = true;
    }
  }
  return { paths, escaped, end };
}

export const scriptKind = (f: string) =>
  f.endsWith('.tsx') ? ts.ScriptKind.TSX : /\.(js|mjs|cjs|jsx)$/.test(f) ? ts.ScriptKind.JS : ts.ScriptKind.TS;

/**
 * 一处引用。how：
 * - import：import、export ... from、import('x').类型（静态）
 * - import()、require：加载目标是能算出来的字符串（字面量、模板、拼接、同文件的 const）
 * - url：new URL('相对路径', import.meta.url) 指向代码文件（比如起 worker）
 * - path：脚本里写的项目路径 'server/xxx.ts'（起子进程、拼路径）
 * target：解析到的项目文件；null 是相对路径找不到文件。unresolved：加载目标算不出来，记下原文。
 * names：import { a, b } 引进来的名字、export { a, b } from 转出去的名字（都按对方导出的名字），import('x').A 的 A。
 */
export type Ref = {
  spec: string;
  target: string | null;
  how: 'import' | 'import()' | 'require' | 'url' | 'path';
  typeOnly: boolean;
  line: number;
  unresolved?: string;
  names?: string[];
};
const parsed = new Map<string, Ref[]>();

/**
 * 同一文件里只声明过一次、也没有同名参数或解构变量遮住的 const（算加载目标时可以代进去），
 * 和 createRequire 造出来的 require（换了名字也认）
 */
function declarations(source: ts.SourceFile) {
  const consts = new Map<string, ts.Expression | null>();
  const requireNames = new Set(['require']);
  // 语法树不带父节点（省解析时间），走的时候自己带上：const 标在外面那层声明列表上
  const collect = (n: ts.Node, parent: ts.Node) => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name)) {
      const init = n.initializer;
      const isConst = ts.isVariableDeclarationList(parent) && !!(parent.flags & ts.NodeFlags.Const);
      consts.set(n.name.text, consts.has(n.name.text) || !isConst || !init ? null : init);
      if (init && ts.isCallExpression(init) && ts.isIdentifier(init.expression) && init.expression.text === 'createRequire')
        requireNames.add(n.name.text);
    } else if ((ts.isParameter(n) || ts.isBindingElement(n)) && ts.isIdentifier(n.name)) consts.set(n.name.text, null);
    ts.forEachChild(n, (child) => collect(child, n));
  };
  collect(source, source);
  return { consts, requireNames };
}

/** 算加载目标的字符串：字面量、模板、拼接、同文件的 const；算不出来是 null */
const evaluator = (consts: Map<string, ts.Expression | null>) => {
  const evaluate = (n: ts.Expression, depth = 0): string | null => {
    if (depth > 8) return null;
    if (ts.isStringLiteralLike(n)) return n.text;
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return evaluate(n.expression, depth + 1);
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const a = evaluate(n.left, depth + 1);
      const b = a === null ? null : evaluate(n.right, depth + 1);
      return a === null || b === null ? null : a + b;
    }
    if (ts.isTemplateExpression(n)) {
      let s = n.head.text;
      for (const span of n.templateSpans) {
        const v = evaluate(span.expression, depth + 1);
        if (v === null) return null;
        s += v + span.literal.text;
      }
      return s;
    }
    if (ts.isIdentifier(n)) {
      const init = consts.get(n.text);
      return init ? evaluate(init, depth + 1) : null;
    }
    return null;
  };
  return evaluate;
};

const isImportMetaUrl = (n: ts.Node | undefined) =>
  !!n && ts.isPropertyAccessExpression(n) && ts.isMetaProperty(n.expression) && n.name.text === 'url';

/** 记一处引用要的东西；fromRoot：spec 是从项目根目录写的路径 */
type Found = { spec: string; how: Ref['how']; typeOnly: boolean; at: ts.Node; fromRoot?: boolean; names?: string[] };
/** 一个文件的取引用过程：记引用、记算不出来的加载目标、算字符串 */
type Collector = {
  source: ts.SourceFile;
  requireNames: Set<string>;
  evaluate: (n: ts.Expression) => string | null;
  add: (found: Found) => void;
  unresolved: (how: Ref['how'], at: ts.Node, expr: ts.Node) => void;
};

function collector(f: string, source: ts.SourceFile, out: Ref[]): Collector {
  // 找 const 和 createRequire 要把整份再走一遍：只在要算加载目标、或文件里写了 createRequire 时才走（多数文件两样都没有）
  let found: ReturnType<typeof declarations> | undefined;
  const decls = () => (found ??= declarations(source));
  let evaluate: Collector['evaluate'] | undefined;
  const lineOf = (at: ts.Node) => source.getLineAndCharacterOfPosition(at.getStart(source)).line + 1;
  return {
    source,
    requireNames: source.text.includes('createRequire') ? decls().requireNames : new Set(['require']),
    evaluate: (n) => (evaluate ??= evaluator(decls().consts))(n),
    add: ({ spec, how, typeOnly, at, fromRoot = false, names }) =>
      void out.push({
        spec,
        target: fromRoot ? (projectFiles.has(spec) ? spec : null) : resolve(f, spec),
        how,
        typeOnly,
        line: lineOf(at),
        ...(names ? { names } : {}),
      }),
    unresolved: (how, at, expr) =>
      void out.push({ spec: '', target: null, how, typeOnly: false, line: lineOf(at), unresolved: expr.getText(source) }),
  };
}

/** import 语句：只引类型（import type，或者引的名字全是 type）算类型引用；记下引进来的名字 */
function importRef(n: ts.ImportDeclaration, spec: string, c: Collector) {
  const clause = n.importClause;
  const named = clause?.namedBindings && ts.isNamedImports(clause.namedBindings) ? clause.namedBindings.elements : null;
  const typeOnly =
    !!clause &&
    (clause.phaseModifier === ts.SyntaxKind.TypeKeyword || (!clause.name && !!named && named.length > 0 && named.every((e) => e.isTypeOnly)));
  const names = named?.map((e) => (e.propertyName || e.name).text);
  if (spec.startsWith('.')) c.add({ spec, how: 'import', typeOnly, at: n, names });
}
/** import、export ... from、import('x').类型：静态引用；认出来返回 true */
function staticRef(n: ts.Node, c: Collector) {
  if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
    importRef(n, n.moduleSpecifier.text, c);
    return true;
  }
  if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
    // export { a, b as c } from：记下按对方导出的名字（a、b）；export * 不记
    const clause = n.exportClause;
    const names = clause && ts.isNamedExports(clause) ? clause.elements.map((e) => (e.propertyName || e.name).text) : undefined;
    if (n.moduleSpecifier.text.startsWith('.')) c.add({ spec: n.moduleSpecifier.text, how: 'import', typeOnly: n.isTypeOnly, at: n, names });
    return true;
  }
  if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal)) {
    const names = n.qualifier ? [n.qualifier.getText(c.source).split('.')[0]] : undefined;
    if (n.argument.literal.text.startsWith('.')) c.add({ spec: n.argument.literal.text, how: 'import', typeOnly: true, at: n, names });
    return true;
  }
  return false;
}

/** 加载目标：相对路径算项目文件；包名、node: 内置是外部依赖，不管；绝对路径、file: 地址看不出是项目里的哪个文件，算看不出来 */
function load(c: Collector, how: Ref['how'], at: ts.Node, arg: ts.Expression | undefined) {
  if (!arg) return;
  const spec = c.evaluate(arg);
  if (spec === null || /^(\/|file:|[a-zA-Z]:[\\/])/.test(spec)) c.unresolved(how, at, arg);
  else if (spec.startsWith('.')) c.add({ spec, how, typeOnly: false, at });
}
const isRequireCall = (n: ts.CallExpression, requireNames: Set<string>) =>
  (ts.isIdentifier(n.expression) && requireNames.has(n.expression.text)) ||
  (ts.isPropertyAccessExpression(n.expression) &&
    ts.isIdentifier(n.expression.expression) &&
    requireNames.has(n.expression.expression.text) &&
    n.expression.name.text === 'resolve');

/** import()、require、new URL(…, import.meta.url)：运行时加载；认出来返回 true */
function dynamicRef(n: ts.Node, c: Collector) {
  if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword) {
    load(c, 'import()', n, n.arguments[0]);
    return true;
  }
  if (ts.isCallExpression(n) && isRequireCall(n, c.requireNames)) {
    load(c, 'require', n, n.arguments[0]);
    return true;
  }
  const target = ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'URL' ? n.arguments : undefined;
  if (!target || !isImportMetaUrl(target[1])) return false;
  // 文件地址：指向代码文件的算引用（比如起 worker），指向目录、模型、数据等资源的不算
  const spec = c.evaluate(target[0]);
  if (spec === null) c.unresolved('url', n, target[0]);
  else if (isCode(withoutQuery(spec))) c.add({ spec, how: 'url', typeOnly: false, at: n });
  return true;
}

/** 脚本里按项目路径写的文件（起子进程、拼路径），从项目根目录算 */
function projectPathRef(n: ts.Node, parent: ts.Node, c: Collector) {
  if (!ts.isStringLiteralLike(n) || !/^(server|shared|src|modules)\/[\w./-]+\.(ts|tsx|mts|cts|js|mjs|cjs|jsx)$/.test(n.text)) return;
  const isSpecifier = (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent)) && parent.moduleSpecifier === n;
  if (!isSpecifier) c.add({ spec: n.text, how: 'path', typeOnly: false, at: n, fromRoot: true });
}

/** 入口文件 export { a, b as c } from './x' 转出去的名字 → 来源文件（c 对应 x）；别的模块经入口引的名字按来源文件算层 */
export function exportSources(entry: string, text?: string): Map<string, string> {
  const source = ts.createSourceFile(entry, text ?? readFileSync(entry, 'utf8'), ts.ScriptTarget.Latest, true, scriptKind(entry));
  const out = new Map<string, string>();
  for (const n of source.statements) {
    if (!ts.isExportDeclaration(n) || !n.moduleSpecifier || !ts.isStringLiteral(n.moduleSpecifier)) continue;
    const target = resolve(entry, n.moduleSpecifier.text);
    if (target && n.exportClause && ts.isNamedExports(n.exportClause))
      for (const e of n.exportClause.elements) out.set(e.name.text, target);
  }
  return out;
}

/**
 * 取引用只走语法树（forEachChild 不进 JSDoc），解析得越少越快：.ts 文件里的 JSDoc 不解析
 * （.js、.mjs 的照旧，ParseForTypeInfo 只跳过不影响类型的那部分），也不建父节点（要用的地方走树时自己带上）
 */
const parseOptions: ts.CreateSourceFileOptions = {
  languageVersion: ts.ScriptTarget.Latest,
  jsDocParsingMode: ts.JSDocParsingMode.ParseForTypeInfo,
};
/**
 * 文字里有这些的文件要整份解析、走整棵树：import(…)（含 import('x').类型）、require 和 createRequire、new URL(…)、
 * 引号开头的项目路径、declare module / global 块；import、URL 后夹注释、文字里有 \u（转义写的名字和路径）的也算。别的文件的引用只可能是顶层的 import、export ... from，走 importStatementsOnly
 */
const needsFullParse = /import\s*(?:\(|\/[/*])|\brequire\b|createRequire|URL\s*(?:\(|\/[/*])|['"`](?:server|shared|src|modules)\/|declare\s+(?:module|global)|\\u/;
/** 行首的 import、export（引用语句的开头） */
const statementStart = /^[ \t]*(?:import|export)\b/gm;
/** 行首起的引用语句（import … from '…'、export … from '…'、import '…'）：和预扫描各数一遍，对不上就整份解析 */
const fromStatements = /^[ \t]*(?:import|export)\b[^;]*?\bfrom\s*['"]|^[ \t]*import\s*['"]/gm;
const blank = (s: string) => s.replace(/[^\r\n]/g, ' ');

/**
 * 只有静态引用的文件省掉整份解析（取引用的大头）：TypeScript 的预扫描（preProcessFile）找出每处引用的位置，
 * 往前找到这句开头的行首 import、export，只留这几句、句间换成空格（换行照留，位置和行号不变）再解析。
 * 预扫描漏掉的写法（比如 export * as X from）靠和 fromStatements 数的句数对不上拦下；
 * 句数对不上、留下的解析出错、每句引的路径和预扫描对不上都回 null，照旧整份解析。
 */
function importStatementsOnly(f: string, text: string): ts.SourceFile | null {
  const specs = ts.preProcessFile(text, true, false).importedFiles.sort((a, b) => a.pos - b.pos);
  if ((text.match(fromStatements)?.length ?? 0) !== specs.length) return null;
  let kept = '',
    at = 0;
  for (const { pos, fileName } of specs) {
    let start = -1;
    statementStart.lastIndex = at;
    for (let m = statementStart.exec(text); m && m.index < pos; m = statementStart.exec(text)) start = m.index;
    if (start < 0) return null;
    // pos 是引号的位置，路径后面还有一个引号
    const end = pos + fileName.length + 2;
    kept += blank(text.slice(at, start)) + text.slice(start, end);
    at = end;
  }
  // 最后一句后面的不用留：位置和行号都从文件开头算，后面截掉不影响
  const source = ts.createSourceFile(f, kept, parseOptions, false, scriptKind(f));
  // 解析出的错不在公开类型里：读不到就当解析出错，整份解析
  const clean = 'parseDiagnostics' in source && Array.isArray(source.parseDiagnostics) && !source.parseDiagnostics.length;
  const same =
    clean &&
    source.statements.length === specs.length &&
    source.statements.every((n, i) => {
      const spec = ts.isImportDeclaration(n) || ts.isExportDeclaration(n) ? n.moduleSpecifier : undefined;
      return !!spec && ts.isStringLiteral(spec) && spec.text === specs[i].fileName;
    });
  return same ? source : null;
}

/** 用 TypeScript 自己的解析器取一个文件的全部引用（text 不给就读文件并记住结果；回归测试直接喂样例） */
export function refsOf(f: string, text?: string): Ref[] {
  const cached = text === undefined ? parsed.get(f) : undefined;
  if (cached) return cached;
  const content = text ?? readFileSync(f, 'utf8');
  const statements = needsFullParse.test(content) ? null : importStatementsOnly(f, content);
  const source = statements ?? ts.createSourceFile(f, content, parseOptions, false, scriptKind(f));
  const out: Ref[] = [];
  const c = collector(f, source, out);
  const visit = (n: ts.Node, parent: ts.Node) => {
    if (!staticRef(n, c) && !dynamicRef(n, c)) projectPathRef(n, parent, c);
    ts.forEachChild(n, (child) => visit(child, n));
  };
  if (statements) for (const n of statements.statements) staticRef(n, c);
  else visit(source, source);
  if (text === undefined) parsed.set(f, out);
  return out;
}
