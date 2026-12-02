// 建表里可展开基础的共用 CHECK。认绑定和冻结对象，展开函数体后仍检查整句 SQL。
import ts from 'typescript';
import { isWord, tokenizeSql } from './module-own-tables-scan.js';
import {
  bindingDeclNode, isReadOnlyObject, resolveIdentifierBinding,
  spliceImportTarget, traceExportOrigin, unwrapValue,
} from './module-sql-bindings.js';
import type { Facts, FileLoader } from './module-sql.js';

const TOOLS = 'modules/core/schema/tools.ts';
const CHECKS = 'modules/core/schema/checks.ts';
const names = new Set(['isDate', 'isDateOrNull', 'isJsonArray', 'isJsonObject', 'isPeriod', 'isPeriodOrNull', 'isSha256']);

export function isSchemaDdlSplice(file: string, expr: ts.Expression) {
  if (!/^modules\/[a-z-]+\/schema\//.test(file)) return false;
  const span = expr.parent;
  if (!ts.isTemplateSpan(span) || !ts.isTemplateExpression(span.parent)) return false;
  const [create, table] = tokenizeSql(span.parent.head.text, []);
  return isWord(create, 'create') && isWord(table, 'table');
}

function frozenMembers(origin: NonNullable<ReturnType<typeof traceExportOrigin>>) {
  const init = unwrapValue(origin.expr);
  if (!ts.isCallExpression(init) || init.arguments.length !== 1) return undefined;
  const target = init.expression;
  if (!ts.isPropertyAccessExpression(target) || target.name.text !== 'freeze') return undefined;
  const object = target.expression;
  if (!ts.isIdentifier(object) || object.text !== 'Object' || resolveIdentifierBinding(origin.facts.source, object))
    return undefined;
  const members = unwrapValue(init.arguments[0]);
  if (!ts.isObjectLiteralExpression(members)) return undefined;
  const shorthand = members.properties.filter(ts.isShorthandPropertyAssignment);
  return shorthand.length === members.properties.length ? shorthand : undefined;
}

const isDestructuringRead = (ref: ts.Identifier) =>
  ts.isVariableDeclaration(ref.parent) && ref.parent.initializer === ref && ts.isObjectBindingPattern(ref.parent.name);

function destructuredMember(sourceFile: ts.SourceFile, callee: ts.Identifier) {
  const binding = resolveIdentifierBinding(sourceFile, callee);
  if ((binding?.kind !== 'top-var' && binding?.kind !== 'local') || !binding.isConst) return undefined;
  const decl = binding.decl;
  if (!decl || !ts.isObjectBindingPattern(decl.name) || !decl.initializer || !ts.isIdentifier(decl.initializer))
    return undefined;
  const member = decl.name.elements.find((e) => ts.isIdentifier(e.name) && e.name.text === callee.text);
  if (!member || member.dotDotDotToken || member.initializer) return undefined;
  const name = member.propertyName ?? member.name;
  if ((!ts.isIdentifier(name) && !ts.isStringLiteral(name)) || !names.has(name.text)) return undefined;
  return { source: decl.initializer, name: name.text };
}

function importedMember(file: string, facts: Facts, loader: FileLoader, callee: ts.Identifier) {
  const member = destructuredMember(facts.source, callee);
  if (!member) return undefined;
  const { source, name } = member;
  const imported = resolveIdentifierBinding(facts.source, source);
  if (imported?.kind !== 'import' || imported.imported !== 'schemaTools') return undefined;
  if (!isReadOnlyObject(facts.source, source.text, bindingDeclNode(imported), 1, isDestructuringRead)) return undefined;
  const fileOfTools = loader.resolveImport(file, imported.spec);
  const origin = fileOfTools && traceExportOrigin(fileOfTools, imported.imported, loader);
  if (!origin || origin.file !== TOOLS) return undefined;
  const property = frozenMembers(origin)?.findLast((p) => p.name.text === name);
  const checkImport = property && spliceImportTarget(origin.facts.source, property.name);
  const checkFile = checkImport && loader.resolveImport(origin.file, checkImport.spec);
  return checkFile ? traceExportOrigin(checkFile, checkImport.exported, loader) : undefined;
}

export function sharedSchemaCheck(file: string, facts: Facts, loader: FileLoader, callee: ts.Expression) {
  if (!ts.isIdentifier(callee)) return undefined;
  // 可空日期/期间的 CHECK 在真实定义内继续调用同文件中的其它 CHECK。
  const origin = file === CHECKS && names.has(callee.text)
    ? traceExportOrigin(file, callee.text, loader)
    : importedMember(file, facts, loader, callee);
  if (origin?.file !== CHECKS || !origin.decl || !ts.isIdentifier(origin.decl.name) || !names.has(origin.decl.name.text))
    return undefined;
  if (file === CHECKS && bindingDeclNode(resolveIdentifierBinding(facts.source, callee)) !== origin.decl)
    return undefined;
  const fn = unwrapValue(origin.expr);
  if (!ts.isArrowFunction(fn) || fn.parameters.length !== 1) return undefined;
  const [column] = fn.parameters;
  return ts.isIdentifier(column.name) && !column.dotDotDotToken && !column.initializer
    ? { file: origin.file, facts: origin.facts, fn }
    : undefined;
}
