import ts from 'typescript';
import { resolveIdentifierBinding, traceExportOrigin } from './module-sql-bindings.js';
import type { Site } from './module-own-tables-statement.js';
import type { SqlString } from './module-sql-text.js';

const openingFile = 'modules/core/server/backup/versioned-sqlite.ts';
const specFile = 'modules/core/server/backup/versioned-sqlite-spec.ts';
const maximumUserVersion = 0x7fff_ffff;

function boundLiteral(source: ts.SourceFile, expr: ts.Expression) {
  const binding = ts.isIdentifier(expr) ? resolveIdentifierBinding(source, expr) : undefined;
  const value = binding?.kind === 'top-var' && binding.isConst ? binding.init : expr;
  return value && ts.isNumericLiteral(value) ? Number(value.text) : undefined;
}

function rejectsNonInteger(source: ts.SourceFile, expr: ts.Expression, version: string): boolean {
  if (!ts.isPrefixUnaryExpression(expr) || expr.operator !== ts.SyntaxKind.ExclamationToken) return false;
  const call = expr.operand;
  if (!ts.isCallExpression(call) || call.questionDotToken || call.arguments.length !== 1) return false;
  const fn = call.expression;
  const value = call.arguments[0];
  return ts.isPropertyAccessExpression(fn) && !fn.questionDotToken && fn.name.text === 'isInteger'
    && ts.isIdentifier(fn.expression) && fn.expression.text === 'Number'
    && !resolveIdentifierBinding(source, fn.expression)
    && ts.isIdentifier(value) && value.text === version;
}

function rejectsOutOfRange(source: ts.SourceFile, expr: ts.Expression, version: string, operator: ts.SyntaxKind, bound: number) {
  return ts.isBinaryExpression(expr) && expr.operatorToken.kind === operator
    && ts.isIdentifier(expr.left) && expr.left.text === version && boundLiteral(source, expr.right) === bound;
}

function alternatives(expr: ts.Expression): ts.Expression[] {
  if (ts.isParenthesizedExpression(expr)) return alternatives(expr.expression);
  return ts.isBinaryExpression(expr) && expr.operatorToken.kind === ts.SyntaxKind.BarBarToken
    ? [...alternatives(expr.left), ...alternatives(expr.right)] : [expr];
}

/** const 保存同一个值，拒绝分支只会抛错，返回之前没有其它可执行语句。 */
function returnsCheckedUserVersion(source: ts.SourceFile, fn: ts.ArrowFunction): boolean {
  if (fn.modifiers?.length || !ts.isBlock(fn.body) || fn.body.statements.length !== 3) return false;
  const [declare, guard, done] = fn.body.statements;
  if (!ts.isVariableStatement(declare) || !(declare.declarationList.flags & ts.NodeFlags.Const)
    || declare.declarationList.declarations.length !== 1) return false;
  const { name, initializer } = declare.declarationList.declarations[0];
  if (!ts.isIdentifier(name) || !initializer || !ts.isReturnStatement(done) || !done.expression
    || !ts.isIdentifier(done.expression) || done.expression.text !== name.text) return false;
  if (!ts.isIfStatement(guard) || guard.elseStatement || !ts.isThrowStatement(guard.thenStatement)) return false;
  const conditions = alternatives(guard.expression);
  return conditions.length === 3
    && conditions.some((c) => rejectsNonInteger(source, c, name.text))
    && conditions.some((c) => rejectsOutOfRange(source, c, name.text, ts.SyntaxKind.LessThanToken, 1))
    && conditions.some((c) => rejectsOutOfRange(source, c, name.text, ts.SyntaxKind.GreaterThanToken, maximumUserVersion));
}

/** 仅证明配置库这一条完整的 PRAGMA 赋值。展开后仍走原来的整句扫描。 */
export function provedUserVersion(site: Site, str: SqlString): boolean {
  if (site.file !== openingFile || str.text.trim().toLowerCase() !== 'pragma user_version=\u0001'
    || str.spliceNodes.length !== 1) return false;
  const call = str.spliceNodes[0];
  if (!ts.isCallExpression(call) || call.questionDotToken || !ts.isIdentifier(call.expression)) return false;
  const binding = resolveIdentifierBinding(site.facts.source, call.expression);
  if (binding?.kind !== 'import' || binding.imported !== 'latestOf') return false;
  const target = site.loader.resolveImport(site.file, binding.spec);
  if (target !== specFile) return false;
  const origin = traceExportOrigin(target, binding.imported, site.loader);
  return !!origin && origin.file === specFile && !!origin.decl
    && !!(ts.getCombinedNodeFlags(origin.decl) & ts.NodeFlags.Const)
    && ts.isArrowFunction(origin.expr) && returnsCheckedUserVersion(origin.facts.source, origin.expr);
}
