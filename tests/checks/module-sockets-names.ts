// 出口的一个名字是不是插座（module-sockets 的取数，docs/架构/插座.md“插座：模块之间只经插座沟通”；
// module-shared-sides 也用这里的 exported 把出口的名字落到声明）：
// 顺着出口的 export … from、export *、export { x }、export default X 和声明文件的 import 找到声明再判。
// - 插座类型：声明在提供方模块 <server|schema|web>/sockets/ 里的 type、interface。
// - 插座值：const 且带类型标注，标注的类型（顺着声明文件的 import 找）是提供方的插座类型。
// 函数声明、类、没标注的常量、命名空间、包里的东西都不算。同一个名字既有类型又有值的，每个声明都是插座才算。
import ts from 'typescript';
import { ownNames } from './module-exports.js';
import { scriptKind } from './module-refs.js';

/** 相对路径 → 项目文件；找不到是 null。真实项目用 module-refs.ts 的 resolve，样例换成认样例文件的 */
export type Resolve = (from: string, spec: string) => string | null;
/** 找声明要的：读文件、解析相对路径 */
export type SourceInput = { read: (f: string) => string; resolve: Resolve };
/** 一个声明：在哪个文件、是哪个节点 */
export type Decl = { file: string; node: ts.Node };
/** 插座值：叫什么、标注的插座类型的声明 */
export type SocketValue = { kind: 'value'; type: Decl };
export type SocketName = { kind: 'type'; decl: Decl } | SocketValue;

/** 插座文件所在模块的目录（modules/<模块>）；不是插座文件是 undefined */
export const socketModuleDir = (f: string) => /^(modules\/[^/]+)\/(?:server|schema|web)\/sockets\//.exec(f)?.[1];
/** 文件所在模块的目录（modules/<模块>） */
export const moduleDir = (f: string) => /^modules\/[^/]+/.exec(f)?.[0];

/** 声明所在的行（从 1 数） */
export const lineOf = (d: Decl) => d.node.getSourceFile().getLineAndCharacterOfPosition(d.node.getStart()).line + 1;
/** type、interface 声明的名字；别的节点是 undefined */
export const typeNameOf = (n: ts.Node) => (ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) ? n.name.text : undefined);
const isTypeDecl = (n: ts.Node) => typeNameOf(n) !== undefined;
const specOf = (n: ts.ImportDeclaration | ts.ExportDeclaration) =>
  n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '';

/** 顶层声明的名字（变量声明只认单个名字的）；节点和 exported 落到的声明是同一个 */
export function declaredName(n: ts.Statement): [string, ts.Node][] {
  if (ts.isVariableStatement(n))
    return n.declarationList.declarations.flatMap((d) => (ts.isIdentifier(d.name) ? [[d.name.text, d] as [string, ts.Node]] : []));
  const named =
    ts.isFunctionDeclaration(n) || ts.isClassDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n) ||
    ts.isEnumDeclaration(n) || ts.isModuleDeclaration(n);
  return named && n.name && ts.isIdentifier(n.name) ? [[n.name.text, n]] : [];
}

/** 找声明的过程：解析过的文件记着，同一个 input 只解析一遍 */
export function declarations({ read, resolve }: SourceInput) {
  const sources = new Map<string, ts.SourceFile>();
  const source = (f: string) => {
    const known = sources.get(f);
    if (known) return known;
    const parsed = ts.createSourceFile(f, read(f), ts.ScriptTarget.Latest, true, scriptKind(f));
    sources.set(f, parsed);
    return parsed;
  };

  /** from 里的 spec 指向的文件导出的 name；包、找不到的文件落到写引用的那个节点（不是插座） */
  const follow = (from: string, at: ts.Node, spec: string, name: string, seen: Set<string>): Decl[] => {
    const target = spec.startsWith('.') ? resolve(from, spec) : null;
    return target ? exported(target, name, seen) : [{ file: from, node: at }];
  };

  /** 文件里叫 name 的本地绑定：顶层声明，或 import 进来的（顺着找到对方的声明） */
  function local(file: string, name: string, seen: Set<string>): Decl[] {
    const out: Decl[] = [];
    for (const n of source(file).statements) {
      for (const [declared, node] of declaredName(n)) if (declared === name) out.push({ file, node });
      if (!ts.isImportDeclaration(n) || !n.importClause) continue;
      const { name: first, namedBindings } = n.importClause;
      if (first?.text === name) out.push(...follow(file, n, specOf(n), 'default', seen));
      if (namedBindings && ts.isNamespaceImport(namedBindings) && namedBindings.name.text === name) out.push({ file, node: namedBindings });
      if (namedBindings && ts.isNamedImports(namedBindings))
        for (const e of namedBindings.elements)
          if (e.name.text === name) out.push(...follow(file, n, specOf(n), (e.propertyName ?? e.name).text, seen));
    }
    return out;
  }

  /** 一条自己写出名字的导出落到哪些声明 */
  function own(file: string, node: ts.Node, seen: Set<string>): Decl[] {
    if (ts.isExportSpecifier(node)) {
      const from = node.parent.parent;
      const inner = (node.propertyName ?? node.name).text;
      return from.moduleSpecifier ? follow(file, from, specOf(from), inner, seen) : local(file, inner, seen);
    }
    if (ts.isExportAssignment(node) && ts.isIdentifier(node.expression)) return local(file, node.expression.text, seen);
    return [{ file, node }];
  }

  /** file 导出的 name 落到哪些声明；自己写出名字的盖过 export * 带来的，seen 防 export * 绕圈 */
  function exported(file: string, name: string, seen = new Set<string>()): Decl[] {
    const key = file + ' ' + name;
    if (seen.has(key)) return [];
    seen.add(key);
    const statements = source(file).statements;
    const mine = statements.flatMap(ownNames).filter(([n]) => n === name);
    if (mine.length || name === 'default') return mine.flatMap(([, node]) => own(file, node, seen));
    return statements.flatMap((n) =>
      ts.isExportDeclaration(n) && !n.exportClause && n.moduleSpecifier ? follow(file, n, specOf(n), name, seen) : [],
    );
  }

  /** 类型标注指向的声明：本文件的 type、interface，或顺着 import 找到的 */
  function annotated(file: string, type: ts.TypeNode): Decl[] {
    if (ts.isImportTypeNode(type) && ts.isLiteralTypeNode(type.argument) && ts.isStringLiteral(type.argument.literal) && type.qualifier)
      return ts.isIdentifier(type.qualifier) ? follow(file, type, type.argument.literal.text, type.qualifier.text, new Set()) : [];
    if (!ts.isTypeReferenceNode(type)) return [];
    const name = type.typeName;
    if (ts.isIdentifier(name)) return local(file, name.text, new Set());
    // ns.Type：ns 是 import * as ns
    if (!ts.isIdentifier(name.left)) return [];
    const ns = local(file, name.left.text, new Set()).find((d) => ts.isNamespaceImport(d.node));
    // NamespaceImport → ImportClause → ImportDeclaration
    const from = ns?.node.parent.parent;
    return from && ts.isImportDeclaration(from) ? follow(file, from, specOf(from), name.right.text, new Set()) : [];
  }

  /** 声明是提供方（dir：modules/<模块>）的插座类型、插座值，还是都不是 */
  function socketOf(decl: Decl, dir: string): SocketName | undefined {
    if (isTypeDecl(decl.node)) return socketModuleDir(decl.file) === dir ? { kind: 'type', decl } : undefined;
    const d = decl.node;
    if (!ts.isVariableDeclaration(d) || !d.type || !(d.parent.flags & ts.NodeFlags.Const)) return undefined;
    const types = annotated(decl.file, d.type);
    const type = types[0];
    return types.length === 1 && isTypeDecl(type.node) && socketModuleDir(type.file) === dir ? { kind: 'value', type } : undefined;
  }

  /** 出口 exit 的名字 name：是插座就回是哪种，不是回 undefined（提供方是出口所在的模块） */
  function socketName(exit: string, name: string): SocketName | undefined {
    const dir = moduleDir(exit);
    const found = exported(exit, name);
    const kinds = dir ? found.map((d) => socketOf(d, dir)) : [];
    if (!kinds.length || kinds.some((k) => !k)) return undefined;
    return kinds.find((k) => k?.kind === 'value') ?? kinds[0];
  }

  return { socketName, exported, source, local, annotated };
}

/** 找声明要的：读文件、解析路径，和同一个 input 合用的一份找声明的过程 */
export type Finder = ReturnType<typeof declarations> & SourceInput;
const shared = new WeakMap<SourceInput, Finder>();
/**
 * 同一个 input 合用一份找声明的过程（解析过的文件记着，几条检查不重复解析）。只读参与的文件（input.files），
 * 别的文件当空的：里面的名字找不到声明，各条检查按认不出报，不会顺着没参与的文件放行
 */
export function declarationsOf(input: SourceInput & { files: string[] }): Finder {
  const cached = shared.get(input);
  if (cached) return cached;
  const known = new Set(input.files);
  const limited = { read: (f: string) => (known.has(f) ? input.read(f) : ''), resolve: input.resolve };
  const found = { ...declarations(limited), ...limited };
  shared.set(input, found);
  return found;
}