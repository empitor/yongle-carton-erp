// 查 SQL 读写检查碰不到的表名依赖：删除图的参数、映射键、表.列和 schema 外键。
// 新命中时向表主人查询或由它登记。只有同名无关或经确认的外键可在 exceptions 里写明理由。
import { readFile } from 'node:fs/promises';
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { splitWords } from './module-core-clean.js';
import { finalModuleOf, tableOwner, tableOwners, tablePrefixOwners } from './module-map.js';
import { expandAt } from './module-own-tables-fragments.js';
import { foreignKeyTargets } from './module-own-tables-scan.js';
import { all, scriptKind } from './module-refs.js';
import { resolveIdentifierBinding, spliceImportTarget, traceExportOrigin, unwrapValue } from './module-sql-bindings.js';
import { buildSqlString, collectStrings, writtenSql, type SqlString } from './module-sql-text.js';
import { makeFileLoader, sqlFacts, type Facts, type FileLoader } from './module-sql.js';

type TableNameException = { file: string; name: string; why: string };
export const tableNameExceptions: readonly TableNameException[] = [
  {
    file: 'server/backup-extras.ts',
    name: 'bots.sqlite',
    why: '备份包里的固定文件名，恢复旧备份也按这个名字查找，不是表和列',
  },
];

type Site = { name: string; line: number };
const tablePattern = [
  'sqlite_sequence',
  ...tableOwners.flatMap(({ tables }) => tables.split(' ')),
  ...tablePrefixOwners.map(({ prefix }) => prefix + '[a-z0-9_]+'),
].join('|');
const tableOrColumn = new RegExp(`^(?:${tablePattern})(?:\\.[a-z][a-z0-9_]*)?$`);
const hasTableValue = new RegExp(`['"\x60](?:${tablePattern})['"\x60]|\\b(?:${tablePattern})\\s*[?:,}]`, 'i');
const graphMethods = new Set(['rows', 'byId', 'ids', 'gone', 'changed', 'remove', 'patch']);
const hasGraphCall = new RegExp(`\\b(?:${[...graphMethods].join('|')})\\s*(?:\\(|['"][ \\t]*\\])`);
const hasContext = /table|headlineOrder/i;
const hasQualifiedTable = new RegExp(`\\b(?:${tablePattern})\\.[a-z]`, 'i');
const hasStringParts = /['"`]\s*\+\s*['"`]|['"`]\.concat\(/;
const isTableName = (name: string) => name === 'headlineOrder' ||
  (/table/i.test(name) && splitWords(name).some((word) => word === 'table' || word === 'tables'));

const nodeName = (node: ts.Node) =>
  ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : undefined;

function tableArgument(call: ts.CallExpression) {
  const callee = unwrapValue(call.expression);
  const member = ts.isPropertyAccessExpression(callee) ? callee.name
    : ts.isElementAccessExpression(callee) ? callee.argumentExpression : callee;
  const method = nodeName(member);
  return method && graphMethods.has(method) ? call.arguments[0] : undefined;
}

/** 局部 const 取表名的写法，与把字符串直接放进参数一道查。 */
function staticName(source: ts.SourceFile, expression: ts.Expression, seen = new Set<ts.Node>()): string | undefined {
  const value = unwrapValue(expression);
  if (seen.has(value)) return undefined;
  seen.add(value);
  if (ts.isIdentifier(value)) {
    const binding = resolveIdentifierBinding(source, value);
    if ((binding?.kind === 'local' || binding?.kind === 'top-var') && binding.isConst && binding.init) {
      return staticName(source, binding.init, seen);
    }
  } else if (writtenSql(value)) {
    const literal = buildSqlString(source, value);
    if (!literal.spliceNodes.length && tableOrColumn.test(literal.text)) return literal.text;
  }
}

function tableOperand(node: ts.Node) {
  const member = ts.isPropertyAccessExpression(node) ? node.name : node;
  return ts.isIdentifier(member) && isTableName(member.text);
}

function tableContext(value: ts.Node) {
  for (let child = value, parent = value.parent; parent; child = parent, parent = parent.parent) {
    if (ts.isCallExpression(parent) && tableArgument(parent) === child) return true;
    if (ts.isBinaryExpression(parent) && tableOperand(child === parent.left ? parent.right : parent.left)) return true;
    if (ts.isVariableDeclaration(parent) || ts.isPropertyAssignment(parent) || ts.isTypeAliasDeclaration(parent)) {
      const name = nodeName(parent.name);
      if (name && isTableName(name)) return true;
    }
    if (ts.isStatement(parent) || ts.isFunctionLike(parent)) return false;
  }
  return false;
}

function nameSites(source: ts.SourceFile): Site[] {
  const sites: Site[] = [];
  const add = (name: string, node: ts.Node) =>
    sites.push({ name, line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
  const visit = (n: ts.Node) => {
    const argument = ts.isCallExpression(n) ? tableArgument(n) : undefined;
    if (argument && !ts.isStringLiteralLike(unwrapValue(argument))) {
      const name = staticName(source, argument);
      if (name) add(name, argument);
    }
    const key = ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isPropertySignature(n)
      ? n.name : undefined;
    const name = ts.isStringLiteralLike(n) ? n : key && ts.isIdentifier(key) ? key : undefined;
    if (name && tableOrColumn.test(name.text) && (name.text.includes('.') || tableContext(name))) add(name.text, name);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return sites;
}

const schemaReference = /^([a-z_]\w*)(?:\s*\(\s*([a-z_]\w*(?:\s*,\s*[a-z_]\w*)*)\s*\))?$/i;

function schemaLiteral(declaration: ts.Expression, member?: string) {
  const declared = unwrapValue(declaration);
  if (!member || !ts.isObjectLiteralExpression(declared)) return declared;
  const property = declared.properties.findLast(
    (p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && nodeName(p.name) === member,
  );
  return property && unwrapValue(property.initializer);
}

function ownerLiteral(facts: Facts, loader: FileLoader, expr: ts.Expression) {
  const file = facts.source.fileName;
  const receiver = unwrapValue(expr);
  const direct = spliceImportTarget(facts.source, receiver);
  const member = !direct && ts.isPropertyAccessExpression(receiver) ? receiver : undefined;
  const imported = direct ?? (member && spliceImportTarget(facts.source, member.expression));
  const target = imported && loader.resolveImport(file, imported.spec);
  if (!imported || !target || !/^modules\/[^/]+\/schema\/index\.ts$/.test(target)) return;
  const origin = traceExportOrigin(target, imported.exported, loader);
  if (!origin || origin.fn || !origin.decl) return;
  const owner = finalModuleOf(origin.file)?.name;
  const value = schemaLiteral(origin.expr, member?.name.text);
  if (owner && finalModuleOf(target)?.name === owner && value && ts.isStringLiteralLike(value))
    return { owner, value: value.text };
}

function nameViolation(file: string, module: string, { name, line }: Site, declaredBy = module): Violation[] {
  const owner = tableOwner(name.split('.')[0], 'final');
  if (!owner || module === owner || declaredBy === owner) return [];
  return [{ module, file, line, what: `表名或列名 ${name}（${owner}）` }];
}

type DynamicReference = Extract<ReturnType<typeof foreignKeyTargets>[number], { kind: 'dynamic' }>;
function foreignSplice(
  facts: Facts, loader: FileLoader, module: string, { target, expr, line }: { target: DynamicReference; expr: ts.Expression; line: number },
): Violation[] {
  const file = facts.source.fileName;
  const parts = target.at === target.start ? expandAt(file, facts, loader, expr) : undefined;
  const names = parts?.map(({ text }) => ({ text, match: schemaReference.exec(text) }));
  if (!names?.length || names.some(({ match }) => !match || !tableOwner(match[1].toLowerCase(), 'final'))) {
    return [{ module, file, line, what: `无法核对外键目标 ${target.splice}，请使用表主人公开的静态引用` }];
  }
  const declared = ownerLiteral(facts, loader, expr);
  return names.flatMap(({ text, match }) => {
    if (!match) return [];
    const table = match[1].toLowerCase();
    const columns = match[2]?.toLowerCase().split(/\s*,\s*/);
    const declaredBy = declared?.value === text ? declared.owner : module;
    return (columns?.map((column) => `${table}.${column}`) ?? [table])
      .flatMap((name) => nameViolation(file, module, { name, line }, declaredBy));
  });
}

const scanForeignKeys = (strings: readonly SqlString[]) =>
  strings.flatMap((sql) => foreignKeyTargets(sql).map((target) => ({ sql, target })));

function foreignKeyViolations(source: ts.SourceFile, module: string, readFile?: (file: string) => string | undefined) {
  const file = source.fileName;
  const found = scanForeignKeys(collectStrings(source));
  const staticHits = found.flatMap(({ sql, target }) => target.kind === 'fixed'
    ? nameViolation(file, module, { name: target.name, line: sql.lines[target.at] ?? sql.line })
    : []);
  if (!found.some(({ target }) => target.kind === 'dynamic')) return staticHits;
  const loader = makeFileLoader(readFile);
  const facts = sqlFacts(file, source.text, loader.resolveImport);
  const dynamicHits = scanForeignKeys(facts.strings).flatMap(({ sql, target }) => {
    const line = sql.lines[target.at] ?? sql.line;
    return target.kind === 'dynamic'
      ? foreignSplice(facts, loader, module, { target, line, expr: sql.spliceNodes[target.index] })
      : [];
  });
  return [...staticHits, ...dynamicHits];
}

export function tableNameViolations(file: string, text: string, readFile?: (file: string) => string | undefined): Violation[] {
  const schema = /^modules\/[^/]+\/schema\//.test(file);
  const escaped = /\\(?:u|x)[0-9a-f{]/i.test(text);
  const graphCall = hasGraphCall.test(text);
  const contextual = (graphCall || hasContext.test(text)) && hasTableValue.test(text);
  const joined = graphCall && hasStringParts.test(text);
  if (!schema && !escaped && !contextual && !joined && !hasQualifiedTable.test(text)) return [];
  const module = finalModuleOf(file)?.name;
  if (!module) return [];
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const names = nameSites(source).flatMap((site) => nameViolation(file, module, site));
  return schema ? [...names, ...foreignKeyViolations(source, module, readFile)] : names;
}

export async function projectTableNames(exceptions: readonly TableNameException[] = tableNameExceptions) {
  const contents = await Promise.all(all.map((file) => readFile(file, 'utf8')));
  const used = new Set<TableNameException>();
  const entries = all.flatMap((file, i) => tableNameViolations(file, contents[i])).filter((entry) => {
    const exception = exceptions.find(({ file, name }) => file === entry.file && entry.what.startsWith(`表名或列名 ${name}（`));
    if (exception) used.add(exception);
    return !exception;
  });
  return { entries, stale: exceptions.filter((entry) => !used.has(entry)) };
}
