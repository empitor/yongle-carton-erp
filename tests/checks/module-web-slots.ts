// 给生成的模块表读取前端插槽合同和正常启动时真正填入的插槽。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { scriptKind } from './module-refs.js';

const assemblyPath = 'src/slots.ts';
const sourceFile = (file: string) =>
  ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, scriptKind(file));

function memberNames(members: readonly (ts.TypeElement | ts.ObjectLiteralElementLike)[], file: string) {
  return members.map((member) => {
    if (!member.name || !ts.isIdentifier(member.name)) throw new Error(`${file} 的插槽名称要能静态读取`);
    return member.name.text;
  });
}

export function projectWebSlots() {
  const statements = sourceFile(assemblyPath).statements;
  const contract = statements.find(
    (node): node is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(node) && node.name.text === 'AppSlots',
  );
  if (!contract) throw new Error(`${assemblyPath} 缺少 AppSlots 声明`);
  const assembly = statements.filter(ts.isVariableStatement)
    .flatMap((node) => [...node.declarationList.declarations]);
  const common = assembly.find((node) => ts.isIdentifier(node.name) && node.name.text === 'slots')?.initializer;
  if (!common || !ts.isObjectLiteralExpression(common)) throw new Error(`${assemblyPath} 缺少 slots 装配`);
  const members = memberNames(contract.members, assemblyPath);
  const commonSlots = new Set(memberNames(common.properties, assemblyPath));
  return members.map((name) => ({ name, always: commonSlots.has(name) }));
}
