// 财务拼表的类型证据：形参类型 FinanceIdTable 按使用处看到的声明展开，每个可能值都得是登记给财务的表名字面量。
// module-own-tables-fragments.ts 展开拼进来的片段时用。
import ts from 'typescript';
import { tableOwner } from './module-map.js';
import { typeDeclaration } from './module-sql-bindings.js';

const isFinanceTable = (table: string) => /^[a-z_][a-z0-9_]*$/.test(table) && tableOwner(table, 'final') === '财务';

/**
 * 这个类型可能取到的每个值；只要有一个说不准是登记给财务的表名（裸模板、string、映射类型这些认不出的写法）就是 undefined。
 * 认：字面量、never、它们的并集和括号、从使用处看得到的类型别名。
 */
function tableNames(node: ts.TypeNode, seen: ReadonlySet<ts.Node>): string[] | undefined {
  if (node.kind === ts.SyntaxKind.NeverKeyword) return [];
  if (ts.isLiteralTypeNode(node))
    return ts.isStringLiteralLike(node.literal) && isFinanceTable(node.literal.text) ? [node.literal.text] : undefined;
  if (ts.isParenthesizedTypeNode(node)) return tableNames(node.type, seen);
  if (ts.isUnionTypeNode(node)) {
    const each = node.types.map((t) => tableNames(t, seen));
    return each.every((names) => names !== undefined) ? each.flat() : undefined;
  }
  if (!ts.isTypeReferenceNode(node) || node.typeArguments || !ts.isIdentifier(node.typeName)) return undefined;
  const alias = typeDeclaration(node, node.typeName.text);
  if (!alias || !ts.isTypeAliasDeclaration(alias) || alias.typeParameters || seen.has(alias)) return undefined;
  return tableNames(alias.type, new Set([...seen, alias]));
}

/** 形参类型是 FinanceIdTable（或受它约束的类型参数）时它可能取到的表名；证不出来是 undefined */
export function financeIdTables(param: ts.ParameterDeclaration): string[] | undefined {
  let type = param.type;
  if (!ts.isIdentifier(param.name) || !type) return undefined;
  const generic = ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) ? typeDeclaration(type, type.typeName.text) : undefined;
  if (generic && ts.isTypeParameterDeclaration(generic)) type = generic.constraint;
  const named = type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName) && type.typeName.text === 'FinanceIdTable';
  return type && named ? tableNames(type, new Set()) : undefined;
}
