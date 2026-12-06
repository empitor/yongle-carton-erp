// 插座的成员覆盖（module-sockets 第 5 条的取数，docs/架构/插座.md“插座：模块之间只经插座沟通”“验收测试”）：
// - 插座类型有哪些成员路径：类型字面量逐层展开，同文件的类型别名、接口顺着展开；函数类型、方法是叶子（如 stock.movements）。
// - 验收测试从插座值点出来了哪些路径：从模块出口 import 进来的插座值起，顺着 a.b.c、a['b'] 点，
//   经 const 别名（const s = v.stock）、解构（const { stock } = v，可以套几层）点出来的也算。
import ts from 'typescript';
import { isWrapper, symbolOf } from './module-exports.js';
import { scriptKind } from './module-refs.js';

/** 一个叶子成员：从插座值起的路径，和它在插座文件里的行号 */
export type Leaf = { path: string[]; line: number };

const lineOf = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
const keyText = (name: ts.PropertyName | ts.BindingName | undefined) =>
  name && (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name)) ? name.text : undefined;

/** 同一个文件里叫 name 的类型别名、接口 */
function localType(source: ts.SourceFile, name: string) {
  return source.statements.find(
    (n): n is ts.TypeAliasDeclaration | ts.InterfaceDeclaration =>
      (ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n)) && n.name.text === name,
  );
}

/** 一个类型能展开出的成员；展不开（函数、别的文件的类型、数组这些）是 undefined。seen 防自己引自己 */
function membersOf(node: ts.Node, seen: Set<string>): ts.TypeElement[] | undefined {
  if (ts.isParenthesizedTypeNode(node)) return membersOf(node.type, seen);
  if (ts.isTypeLiteralNode(node)) return [...node.members];
  if (ts.isTypeAliasDeclaration(node)) return membersOf(node.type, seen);
  if (ts.isInterfaceDeclaration(node)) {
    const bases = (node.heritageClauses ?? []).flatMap((h) => h.types.flatMap((t) => membersOf(t.expression, seen) ?? []));
    return [...bases, ...node.members];
  }
  if (ts.isIntersectionTypeNode(node)) {
    const parts = node.types.map((t) => membersOf(t, seen));
    return parts.some((p) => p) ? parts.flatMap((p) => p ?? []) : undefined;
  }
  const name = ts.isTypeReferenceNode(node) && ts.isIdentifier(node.typeName) ? node.typeName : ts.isIdentifier(node) ? node : undefined;
  if (!name || seen.has(name.text)) return undefined;
  const found = localType(node.getSourceFile(), name.text);
  return found && membersOf(found, new Set([...seen, name.text]));
}

/** 一个成员往下的叶子 */
function leavesOf(member: ts.TypeElement, prefix: string[], seen: Set<string>): Leaf[] {
  if (ts.isCallSignatureDeclaration(member) || ts.isConstructSignatureDeclaration(member)) return [{ path: prefix, line: lineOf(member) }];
  const key = keyText(member.name);
  if (key === undefined) return [];
  const path = [...prefix, key];
  const type = ts.isPropertySignature(member) ? member.type : undefined;
  const inner = type && !ts.isFunctionTypeNode(type) ? membersOf(type, seen) : undefined;
  const below = inner?.flatMap((m) => leavesOf(m, path, seen)) ?? [];
  return below.length ? below : [{ path, line: lineOf(member) }];
}

/** 插座类型（type 或 interface 声明）的全部叶子路径；整个是函数这类展不开的，叶子就是插座值本身（空路径） */
export function socketLeaves(decl: ts.Node): Leaf[] {
  const seen = new Set(ts.isTypeAliasDeclaration(decl) || ts.isInterfaceDeclaration(decl) ? [decl.name.text] : []);
  const members = membersOf(decl, seen);
  const leaves = members?.flatMap((m) => leavesOf(m, [], seen)) ?? [];
  return leaves.length ? leaves : [{ path: [], line: lineOf(decl) }];
}

/** 套着的写法往外剥：(x)、x as T、x! */
function outer(n: ts.Node) {
  let at = n;
  while (isWrapper(at.parent)) at = at.parent;
  return at;
}

/** 从 n 起往外顺着 .b、['b'] 点：点出来的路径（接在 base 后面）和点完的那个表达式 */
function chainFrom(n: ts.Node, base: string[]) {
  const path = [...base];
  let at = outer(n);
  for (;;) {
    const p = at.parent;
    if (ts.isPropertyAccessExpression(p) && p.expression === at) path.push(p.name.text);
    else if (ts.isElementAccessExpression(p) && p.expression === at && ts.isStringLiteralLike(p.argumentExpression))
      path.push(p.argumentExpression.text);
    else return { path, at };
    at = outer(p);
  }
}

/**
 * 验收测试里从插座值点出来的路径（都从模块出口的名字起：[插座值名, 成员, …]）。
 * roots：import 进来的哪些绑定指向插座值所在的出口；命名空间引入（import * as m）的路径从空开始
 */
export function accessPaths(file: string, text: string, isRoot: (spec: string) => boolean): string[][] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const tracked = new Map<ts.Symbol, string[]>();
  const track = (name: ts.Identifier, path: string[]) => {
    const symbol = symbolOf(name);
    if (!symbol || tracked.has(symbol)) return false;
    tracked.set(symbol, path);
    return true;
  };
  for (const n of source.statements) {
    if (!ts.isImportDeclaration(n) || !ts.isStringLiteral(n.moduleSpecifier) || !isRoot(n.moduleSpecifier.text)) continue;
    const bindings = n.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) track(bindings.name, []);
    if (bindings && ts.isNamedImports(bindings)) for (const e of bindings.elements) track(e.name, [(e.propertyName ?? e.name).text]);
  }
  /** 解构：const { a, b: c, d: { e } } = …，每个名字记它对应的路径 */
  const destructure = (pattern: ts.ObjectBindingPattern, path: string[]): boolean =>
    pattern.elements
      .map((e) => {
        const key = keyText(e.propertyName ?? e.name);
        if (e.dotDotDotToken || key === undefined) return false;
        return ts.isObjectBindingPattern(e.name) ? destructure(e.name, [...path, key]) : ts.isIdentifier(e.name) && track(e.name, [...path, key]);
      })
      .some(Boolean);
  const pass = () => {
    const paths: string[][] = [];
    let grew = false;
    const visit = (n: ts.Node) => {
      const symbol = ts.isIdentifier(n) ? symbolOf(n) : undefined;
      const base = symbol && tracked.get(symbol);
      if (base) {
        const { path, at } = chainFrom(n, base);
        paths.push(path);
        const p = at.parent;
        if (ts.isVariableDeclaration(p) && p.initializer === at && p.parent.flags & ts.NodeFlags.Const)
          grew = (ts.isIdentifier(p.name) ? track(p.name, path) : ts.isObjectBindingPattern(p.name) && destructure(p.name, path)) || grew;
      }
      ts.forEachChild(n, visit);
    };
    visit(source);
    return { paths, grew };
  };
  // 别名可能写在用它的地方后面（函数里先用、外面后声明），记到没有新别名为止
  for (;;) {
    const { paths, grew } = pass();
    if (!grew) return paths;
  }
}

/** 叶子有没有被点到：某条路径以 [插座值名, ...叶子] 开头 */
export const covered = (leaf: Leaf, name: string, paths: string[][]) => {
  const want = [name, ...leaf.path];
  return paths.some((p) => p.length >= want.length && want.every((s, i) => p[i] === s));
};
