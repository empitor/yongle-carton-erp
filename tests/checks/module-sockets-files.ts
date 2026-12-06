// 插座文件的写法（module-sockets 第 2 条，docs/架构/插座.md“插座：模块之间只经插座沟通”“插座文件”）：
// modules/<模块>/<server|schema|web>/sockets/<名字>.ts 只许有 type、interface 声明和全是类型的 import；
// 引用只许指向本模块 shared/、同一个 sockets/ 目录、别的模块出口、node: 内置和 zod；文件名小写连字符。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { isEntry } from './module-map.js';
import type { SourceInput } from './module-sockets-names.js';

/** 插座目录下的文件：modules/<模块>/<server|schema|web>/sockets/ 下的（含套了子目录、写错名字的，都要查） */
export const isSocketPath = (f: string) => /^modules\/[^/]+\/(?:server|schema|web)\/sockets\//.test(f);
/** 合格的插座文件位置和名字：直接在 sockets/ 下、小写字母数字和连字符、.ts */
const SOCKET_FILE = /^modules\/[^/]+\/(?:server|schema|web)\/sockets\/[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.ts$/;
const SEE = '（docs/架构/插座.md“插座：模块之间只经插座沟通”）';

const lineOf = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;

/** import 只引类型：import type …，或每个名字都带 type（不带默认导入、不是只为加载） */
function typeOnly(n: ts.ImportDeclaration) {
  const clause = n.importClause;
  if (!clause) return false;
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  const named = clause.namedBindings;
  return !clause.name && !!named && ts.isNamedImports(named) && named.elements.length > 0 && named.elements.every((e) => e.isTypeOnly);
}

/** 不是 type、interface、全是类型的 import 的语句 */
const statementProblem = (n: ts.Statement) =>
  ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) || (ts.isImportDeclaration(n) && typeOnly(n))
    ? undefined
    : ts.isImportDeclaration(n)
      ? '插座文件只用 import type 引类型'
      : '插座文件只写 type、interface，实现放在模块里、用类型标注对上插座';

/** 文件里写的每个引用目标：import、export … from、import('…') 类型 */
function specsIn(source: ts.SourceFile) {
  const out: { spec: string; at: ts.Node }[] = [];
  const visit = (n: ts.Node) => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier))
      out.push({ spec: n.moduleSpecifier.text, at: n });
    if (ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument) && ts.isStringLiteral(n.argument.literal))
      out.push({ spec: n.argument.literal.text, at: n });
    ts.forEachChild(n, visit);
  };
  visit(source);
  return out;
}

/** 引用目标合不合规矩；不合的回原因 */
function referenceProblem(file: string, spec: string, resolve: SourceInput['resolve']) {
  if (spec.startsWith('node:') || spec === 'zod') return undefined;
  if (!spec.startsWith('.')) return '引了包 ' + spec + '：插座文件只引 node: 内置和 zod';
  const target = resolve(file, spec);
  if (!target) return '引了找不到的文件 ' + spec;
  const own = /^modules\/[^/]+\//.exec(file)?.[0] ?? '';
  const sameDir = target.slice(0, target.lastIndexOf('/')) === file.slice(0, file.lastIndexOf('/'));
  if (sameDir || target.startsWith(own + 'shared/') || (isEntry(target) && !target.startsWith(own))) return undefined;
  return '引了 ' + target + '：插座文件只引本模块 shared/、同一个 sockets/ 目录、别的模块出口，不引本模块的实现';
}

/** 第 2 条：插座文件的名字、语句和引用，一处不合一条 */
export function socketFileViolations(input: SourceInput & { files: string[] }, moduleOf: (f: string) => string): Violation[] {
  return input.files.filter(isSocketPath).flatMap((file) => {
    const v = (line: number, what: string): Violation => ({ module: moduleOf(file), file, line, what: what + SEE });
    const name = SOCKET_FILE.test(file) ? [] : [v(1, '插座文件直接放在 sockets/ 下，名字小写连字符、.ts（插座值名的连字符写法）')];
    const source = ts.createSourceFile(file, input.read(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const statements = source.statements.flatMap((n) => {
      const problem = statementProblem(n);
      return problem ? [v(lineOf(n), problem)] : [];
    });
    const references = specsIn(source).flatMap(({ spec, at }) => {
      const problem = referenceProblem(file, spec, input.resolve);
      return problem ? [v(lineOf(at), problem)] : [];
    });
    return [...name, ...statements, ...references];
  });
}
