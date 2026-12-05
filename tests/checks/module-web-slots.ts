// 给生成的模块表读取前端插槽合同和正常启动时真正填入的插槽。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { scriptKind } from './module-refs.js';

/** 外壳装配（登录后）：插槽合同 AppSlots 和 slots 字面量 */
const assemblyPath = 'src/slots.ts';
/** 入口装配（页面一打开，登录页就要用）：loginSlots 字面量；安卓 App 里另加 saveFile */
const entryPath = 'src/app-start.ts';
const sourceFile = (file: string) =>
  ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, scriptKind(file));

function memberNames(members: readonly (ts.TypeElement | ts.ObjectLiteralElementLike)[], file: string) {
  return members.map((member) => {
    if (!member.name || !ts.isIdentifier(member.name)) throw new Error(`${file} 的插槽名称要能静态读取`);
    return member.name.text;
  });
}

/** 文件里任一层名叫 name 的变量的对象字面量（loginSlots 在函数里），取它的键 */
function literalKeys(file: string, name: string) {
  let found: ts.ObjectLiteralExpression | undefined;
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name && node.initializer && ts.isObjectLiteralExpression(node.initializer))
      found = node.initializer;
    ts.forEachChild(node, visit);
  };
  visit(sourceFile(file));
  if (!found) throw new Error(`${file} 缺少 ${name} 装配`);
  return new Set(memberNames(found.properties, file));
}

/** 每个插槽什么时候装上：页面一打开（入口）、登录后（外壳）、只在安卓 App 里 */
export type SlotTiming = 'start' | 'signedIn' | 'android';

export function projectWebSlots(): { name: string; when: SlotTiming }[] {
  const contract = sourceFile(assemblyPath).statements.find(
    (node): node is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(node) && node.name.text === 'AppSlots',
  );
  if (!contract) throw new Error(`${assemblyPath} 缺少 AppSlots 声明`);
  const entry = literalKeys(entryPath, 'loginSlots');
  const shell = literalKeys(assemblyPath, 'slots');
  return memberNames(contract.members, assemblyPath).map((name) => ({
    name,
    when: entry.has(name) ? 'start' : shell.has(name) ? 'signedIn' : 'android',
  }));
}
