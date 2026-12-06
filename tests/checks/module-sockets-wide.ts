// 插座露出整个服务（module-sockets 第 13 条，docs/架构/插座.md“插座：模块之间只经插座沟通”）：插座只露使用方真在用的成员，
// 成员（含函数返回值）的类型落到类、整个服务对象或整个模块上，使用方经插座就拿到了提供方的整个实现。两处查：
// - 插座文件里：InstanceType<…>、typeof import('…')（不点名字）、typeof 整个命名空间、共用层（shared/）里的类。
//   别家出口的服务类、实现类型归第 10 条；本模块的实现插座文件引不到（第 2 条）。
// - 插座值标注时填的类型参数（financeFacts: X<这里>）：写在实现里，第 2、10 条管不到。只许用插座文件、shared/、基础里的形状，
//   别家的插座值（typeof 值名）、包和全局类型；实现里的类型顺着展开查，落到类、InstanceType、typeof 实现里的值、整个模块就报。
//   给装配的（<提供方>ForApp）不查：装配要拿的实例由类型参数 Own 填（插座.md“服务端插座”），装配交给别家时再换成窄形状。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { isSocketPath } from './module-sockets-files.js';
import { declarations, declaredName, lineOf, typeNameOf, type Decl, type SourceInput } from './module-sockets-names.js';
import type { SocketValueAt } from './module-sockets-tests.js';

const SEE = '（docs/架构/插座.md“插座：模块之间只经插座沟通”）';
const isCore = (f: string) => f.startsWith('modules/core/');
const isShared = (f: string) => /^modules\/[^/]+\/shared\//.test(f);
const isTypeDecl = (n: ts.Node) => typeNameOf(n) !== undefined;
const nodeLine = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
const specOf = (n: ts.ImportDeclaration) => (ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '');

/** 名字最左边的那个标识符（a.b.c → a） */
function leftmost(name: ts.EntityName | ts.Expression): ts.Identifier | undefined {
  if (ts.isIdentifier(name)) return name;
  if (ts.isQualifiedName(name)) return leftmost(name.left);
  return ts.isPropertyAccessExpression(name) ? leftmost(name.expression) : undefined;
}

/** 找声明要的：读文件、解析路径，和同一个 input 共用的一份找声明的过程（解析过的文件记着） */
type Finder = ReturnType<typeof declarations> & SourceInput;
/** 一处露出整个服务：在哪个节点、露出了什么 */
type Wide = { at: ts.Node; what: string };
/** 文件里一个名字从哪来：本文件声明的（here）、引进来的（target 是解析到的文件，包是 null）、全局的（undefined）；namespace 是 import * as */
type Origin = { here: true } | { here: false; target: string | null; namespace: boolean } | undefined;

function originOf(found: Finder, file: string, name: string): Origin {
  for (const n of found.source(file).statements) {
    if (declaredName(n).some(([declared]) => declared === name)) return { here: true };
    const clause = ts.isImportDeclaration(n) ? n.importClause : undefined;
    if (!clause || !ts.isImportDeclaration(n)) continue;
    const bindings = clause.namedBindings;
    const namespace = !!bindings && ts.isNamespaceImport(bindings) && bindings.name.text === name;
    const named = !!bindings && ts.isNamedImports(bindings) && bindings.elements.some((e) => e.name.text === name);
    if (clause.name?.text !== name && !namespace && !named) continue;
    const spec = specOf(n);
    return { here: false, target: spec.startsWith('.') ? found.resolve(file, spec) : null, namespace };
  }
  return undefined;
}

/**
 * 一个类型节点里露出整个服务的写法。implementation 为 true 时（插座值的类型参数）实现里的类型顺着展开、实现里的值也报；
 * 为 false 时（插座文件）只顺着本文件和 shared/ 找，只报类、InstanceType 和整个模块。基础、包、全局的不找
 */
function wideIn(root: ts.Node, file: string, found: Finder, implementation: boolean): Wide[] {
  const out: Wide[] = [];
  const seen = new Set<ts.Node>();
  const follows = (o: Origin) =>
    !!o && (o.here || (o.target !== null && !isCore(o.target) && (implementation || isShared(o.target))));
  const isSocketValue = (d: Decl) =>
    ts.isVariableDeclaration(d.node) && !!d.node.type && found.annotated(d.file, d.node.type).some((t) => isTypeDecl(t.node) && isSocketPath(t.file));
  const judge = (decls: Decl[], at: ts.Node, text: string) => {
    for (const d of decls) {
      if (isCore(d.file) || ts.isImportDeclaration(d.node)) continue;
      if (ts.isClassDeclaration(d.node)) {
        if (implementation || isShared(d.file)) out.push({ at, what: '类 ' + text });
      } else if (ts.isNamespaceImport(d.node)) {
        out.push({ at, what: '整个模块 ' + text });
      } else if (!implementation || isSocketPath(d.file) || isShared(d.file)) {
        continue;
      } else if (isTypeDecl(d.node)) {
        if (!seen.has(d.node)) {
          seen.add(d.node);
          visit(d.node, d.file);
        }
      } else if (!isSocketValue(d)) {
        out.push({ at, what: '实现里的 ' + text });
      }
    }
  };
  /** 一个名字（a 或 a.b.c）：本文件声明的、该顺着找的引进来的，交给 judge */
  const named = (name: ts.EntityName | ts.Expression, node: ts.Node, at: string, text: string) => {
    const first = leftmost(name);
    const origin = first && originOf(found, at, first.text);
    if (!first || !follows(origin)) return;
    const decls = ts.isIdentifier(name) || !ts.isTypeReferenceNode(node) ? found.local(at, first.text, new Set()) : found.annotated(at, node);
    judge(decls, node, text);
  };
  /** typeof 名字：引进来的整个命名空间（import * as）报整个模块，别的照名字查；typeof a.b 点了成员的不查 */
  const typeQuery = (node: ts.TypeQueryNode, name: ts.Identifier, at: string) => {
    const origin = originOf(found, at, name.text);
    if (origin && !origin.here && origin.namespace && origin.target !== null) out.push({ at: node, what: '整个模块 ' + node.getText() });
    else named(name, node, at, node.getText());
  };
  function visit(node: ts.Node, at: string) {
    if (ts.isTypeReferenceNode(node)) {
      const first = leftmost(node.typeName);
      if (first?.text === 'InstanceType' && originOf(found, at, first.text) === undefined) out.push({ at: node, what: '类的实例 ' + node.getText() });
      else named(node.typeName, node, at, node.typeName.getText());
    } else if (ts.isTypeQueryNode(node) && ts.isIdentifier(node.exprName)) {
      typeQuery(node, node.exprName, at);
    } else if (ts.isImportTypeNode(node) && node.isTypeOf && !node.qualifier) {
      out.push({ at: node, what: '整个模块 ' + node.getText() });
    } else if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal)) {
      const target = found.resolve(at, node.argument.literal.text);
      if (follows({ here: false, target, namespace: false })) judge(found.annotated(at, node), node, node.getText());
    } else if (ts.isExpressionWithTypeArguments(node)) {
      named(node.expression, node, at, node.expression.getText());
    }
    ts.forEachChild(node, (child) => visit(child, at));
  }
  visit(root, file);
  return out;
}

/** 插座文件里每个 type、interface 声明里露出整个服务的写法 */
export function wideSocketFileViolations(input: SourceInput & { files: string[] }, familyOf: (f: string) => string): Violation[] {
  const found = { ...declarations(input), ...input };
  return input.files.filter(isSocketPath).flatMap((file) =>
    found.source(file).statements.filter(isTypeDecl).flatMap((n) => wideIn(n, file, found, false).map((w) => ({
      module: familyOf(file), file, line: nodeLine(w.at),
      what: '插座 ' + typeNameOf(n) + ' 露出了整个服务：' + w.what + '；插座类型写成窄形状，只露使用方真在用的成员' + SEE,
    }))));
}

/** 插座值标注时填的类型参数里露出整个服务的写法（给装配的不查） */
export function wideTypeArgumentViolations(input: SourceInput, values: SocketValueAt[], familyOf: (f: string) => string): Violation[] {
  const found = { ...declarations(input), ...input };
  return values.filter((v) => !/ForApp$/.test(v.name)).flatMap((v) =>
    found.exported(v.exit, v.name).flatMap((d) => {
      const type = ts.isVariableDeclaration(d.node) ? d.node.type : undefined;
      const args = type && ts.isTypeReferenceNode(type) ? type.typeArguments ?? [] : [];
      return args.flatMap((arg) => wideIn(arg, d.file, found, true)).map((w) => ({
        module: familyOf(d.file), file: d.file, line: lineOf(d),
        what: '插座值 ' + v.name + ' 标注时填的类型参数露出了整个服务：' + w.what + '（' + w.at.getSourceFile().fileName + ':' + nodeLine(w.at) +
          '）；类型参数只填插座文件、shared/、基础里的窄形状或别家的插座值，只露使用方真在用的成员' + SEE,
      }));
    }));
}
