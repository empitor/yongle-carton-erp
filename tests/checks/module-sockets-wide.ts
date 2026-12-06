// 插座露出整个服务（module-sockets 第 13 条，docs/架构/插座.md“插座：模块之间只经插座沟通”）：插座只露使用方真在用的成员，
// 成员（含函数返回值）的类型落到类、整个服务对象或整个模块上，使用方经插座就拿到了提供方的整个实现。
// 认得的才放行：类型里写到的每个名字（类型引用、typeof 名字、import('…').名字，a.b.c 按最左边的 a 找声明）都要落到下面一种，
// 落不到的一律报“认不出”。每种放行的叶子靠什么保证是窄的写在后面：
// - 插座文件里的 type、interface（本模块、别家的都算）：各插座文件自己也照这条查；
// - 基础（modules/core/）里的任何声明：基础不是业务服务，模块表只许往下用它；
// - shared/ 里的 type、interface：展开再查（套几层别名都查得到）；
// - shared/ 里的值、函数（typeof 它）：业务模块 shared/ 里不写类（本文件 sharedClassViolations），shared/ 又引不到 server/、web/，
//   值和函数的类型落不到服务类上；
// - 插座值（标注的类型是插座文件里的 type、interface 的 const，typeof 它、点它的成员）：顺着它的标注接着查（标注里填的类型参数
//   照实现里的写法展开），标注的插座类型叫 …ForApp 的（给装配的）直接报；
// - 枚举；这个名字所在作用域里的类型参数：泛型声明的 <T>、映射类型的键（只在约束以外）、infer（只在条件类型的真分支）；
// - 登记过的全局类型（GLOBAL_TYPES，都是数据和容器）和包（PACKAGES，zod 的形状、node: 内置模块）。
// 报的：类、InstanceType、typeof 整个模块或命名空间、给装配的插座值、实现里的值和函数，和上面认不出的。两处查：
// - 插座文件里每个 type、interface（实现里的类型插座文件引不到，第 2 条；这里也报认不出）。
// - 插座值标注时填的类型参数（financeFacts: X<这里>）：写在实现里，第 2、10 条管不到；实现里的 type、interface 顺着展开查。
//   标注的插座类型叫 <提供方>ForApp 的（给装配的）自己的类型参数不查：装配要拿的实例由类型参数 Own 填（插座.md“服务端插座”），
//   只限装配那一个插座的直接 Own；经它转给别家插座的（typeof 它）照报，给装配的插座值也只许装配引（module-sockets.ts forAppUseViolations）。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { isSocketPath } from './module-sockets-files.js';
import { declarations, lineOf, typeNameOf, type Decl, type SourceInput } from './module-sockets-names.js';
import type { SocketValueAt } from './module-sockets-tests.js';

const SEE = '（docs/架构/插座.md“插座：模块之间只经插座沟通”）';
/** 认得的全局类型：TS 自带的工具类型、容器和浏览器、Node 里的数据类型（都不是服务对象） */
export const GLOBAL_TYPES = new Set([
  'Array', 'ReadonlyArray', 'Record', 'Partial', 'Required', 'Readonly', 'Pick', 'Omit', 'Exclude', 'Extract', 'NonNullable',
  'ReturnType', 'Parameters', 'Awaited', 'Promise', 'PromiseLike', 'Map', 'ReadonlyMap', 'Set', 'ReadonlySet', 'Iterable',
  'Date', 'Error', 'RegExp', 'Uint8Array', 'ArrayBuffer', 'Buffer', 'AbortSignal', 'Blob', 'File', 'URL', 'Response',
  'Uppercase', 'Lowercase', 'Capitalize', 'Uncapitalize', 'NoInfer', 'ReadableStream',
]);
/** 认得的包：zod 的类型、Node 内置模块（第 2 条许插座文件引的就这两种） */
const PACKAGES = (spec: string) => spec === 'zod' || spec.startsWith('node:');
const isCore = (f: string) => f.startsWith('modules/core/');
const isShared = (f: string) => /^modules\/[^/]+\/shared\//.test(f);
const isTypeDecl = (n: ts.Node) => typeNameOf(n) !== undefined;
/** 给装配的插座类型：照起名规矩叫 <提供方>ForApp（前端的 <提供方>WebForApp 也是），按声明的名字认，引进来换名也认得 */
export const isForAppType = (d: Decl) => /ForApp$/.test(typeNameOf(d.node) ?? '');
const nodeLine = (n: ts.Node) => n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;

/** 名字最左边的那个标识符（a.b.c → a） */
function leftmost(name: ts.EntityName | ts.Expression): ts.Identifier | undefined {
  if (ts.isIdentifier(name)) return name;
  if (ts.isQualifiedName(name)) return leftmost(name.left);
  return ts.isPropertyAccessExpression(name) ? leftmost(name.expression) : undefined;
}

/**
 * 名字是不是写到它的地方所在作用域里的类型参数：外层泛型声明的 <T>；映射类型 [K in …] 的 K，只在约束以外；
 * 条件类型里 infer 出来的，只在真分支（假分支、被查的类型、映射的约束里同名的是外面的名字）
 */
function isTypeParameter(at: ts.Node, name: string) {
  const named = (list: readonly ts.TypeParameterDeclaration[] | undefined) => !!list?.some((p) => p.name.text === name);
  const infers = (node: ts.Node): boolean => (ts.isInferTypeNode(node) && node.typeParameter.name.text === name) || !!ts.forEachChild(node, infers);
  for (let child: ts.Node = at, n: ts.Node | undefined = at.parent; n && !ts.isSourceFile(n); child = n, n = n.parent) {
    const own = ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isClassLike(n) || ts.isFunctionLike(n) ? n.typeParameters : undefined;
    if (named(own)) return true;
    if (ts.isMappedTypeNode(n) && n.typeParameter.name.text === name && child !== n.typeParameter) return true;
    if (ts.isConditionalTypeNode(n) && child === n.trueType && infers(n.extendsType)) return true;
  }
  return false;
}

/** 名字是从基础（modules/core/）引进来的：基础里的都认，不用再顺着找 */
function importedFromCore(found: Finder, file: string, name: string) {
  return found.source(file).statements.some((n) => {
    const clause = ts.isImportDeclaration(n) ? n.importClause : undefined;
    if (!clause || !ts.isImportDeclaration(n) || !ts.isStringLiteral(n.moduleSpecifier)) return false;
    const b = clause.namedBindings;
    const binds = clause.name?.text === name || (!!b && (ts.isNamespaceImport(b) ? b.name.text === name : b.elements.some((e) => e.name.text === name)));
    const target = binds && n.moduleSpecifier.text.startsWith('.') ? found.resolve(file, n.moduleSpecifier.text) : null;
    return !!target && isCore(target);
  });
}

/** 判定只读参与的文件（别的文件当空的，里面的名字就认不出）；基础的不读，引进来就认 */
const finder = (input: SourceInput & { files: string[] }): Finder => {
  const known = new Set(input.files);
  const limited = { read: (f: string) => (known.has(f) ? input.read(f) : ''), resolve: input.resolve };
  return { ...declarations(limited), ...limited };
};

/** 找声明要的：读文件、解析路径，和同一个 input 共用的一份找声明的过程（解析过的文件记着） */
type Finder = ReturnType<typeof declarations> & SourceInput;
/** 一处露出整个服务：在哪个节点、露出了什么 */
type Wide = { at: ts.Node; what: string };
/**
 * 另外展开过的节点查出的（shared/ 的 type、interface，插座值的标注；同一次判定里记着，不重复展开）。
 * 实现里的类型展不展开（implementation）结果不同，分开记
 */
type Expanded = { implementation: Map<ts.Node, Wide[]>; socket: Map<ts.Node, Wide[]> };
const newExpanded = (): Expanded => ({ implementation: new Map(), socket: new Map() });

/**
 * 判一个找到的声明要的：expand 就地展开（实现里的、在 shared/ 里时 shared/ 的）；
 * via 另外展开一个节点（shared/ 的类型、插座值的标注），查出的报在引用处、前面加上 prefix
 */
type JudgeContext = {
  found: Finder;
  implementation: boolean;
  out: Wide[];
  unknown: (at: ts.Node, text: string) => void;
  inShared: boolean;
  expand: (d: Decl) => void;
  via: (node: ts.Node, file: string, implementation: boolean, at: ts.Node, prefix: string) => void;
};

/**
 * 找到的一个声明认不认得：基础的、枚举、插座文件里的类型、shared/ 的值认；shared/ 和实现里的类型展开；
 * 插座值顺着标注查（给装配的报）；别的报
 */
function judge(c: JudgeContext) {
  const judgeType = (d: Decl, at: ts.Node, text: string) => {
    if (isSocketPath(d.file)) return;
    if (isShared(d.file)) {
      if (c.inShared) c.expand(d);
      else c.via(d.node, d.file, c.implementation, at, 'shared/ 的 ' + text + ' 里的');
    } else if (c.implementation) c.expand(d);
    else c.out.push({ at, what: '实现里的类型 ' + text });
  };
  const judgeValue = (d: Decl, at: ts.Node, text: string) => {
    const type = ts.isVariableDeclaration(d.node) ? d.node.type : undefined;
    const sockets = type ? c.found.annotated(d.file, type).filter((t) => isTypeDecl(t.node) && isSocketPath(t.file)) : [];
    if (sockets.some(isForAppType)) c.out.push({ at, what: '给装配的插座值 ' + text });
    else if (type && sockets.length) c.via(type, d.file, true, at, '插座值 ' + text + ' 的标注里的');
    else if (!isShared(d.file)) c.out.push({ at, what: '实现里的 ' + text });
  };
  return (d: Decl, at: ts.Node, text: string) => {
    const n = d.node;
    if (isCore(d.file) || ts.isEnumDeclaration(n)) return;
    if (ts.isImportDeclaration(n)) {
      if (!ts.isStringLiteral(n.moduleSpecifier) || !PACKAGES(n.moduleSpecifier.text)) c.unknown(at, text + '（包里的，只认 zod 和 node: 内置模块）');
    } else if (ts.isClassDeclaration(n)) c.out.push({ at, what: '类 ' + text });
    else if (ts.isNamespaceImport(n)) c.out.push({ at, what: '整个模块 ' + text });
    else if (isTypeDecl(n)) judgeType(d, at, text);
    else if (ts.isVariableDeclaration(n) || ts.isFunctionDeclaration(n)) judgeValue(d, at, text);
    else c.unknown(at, text);
  };
}

/**
 * 一个类型节点里认不出或露出整个服务的写法。implementation 为 true 时（插座值的类型参数）实现里的 type、interface 顺着展开；
 * 为 false 时（插座文件）实现里的类型报认不出。shared/ 里的 type、interface 单独展开（记在 cache），报在引用它的地方
 */
function wideIn(root: ts.Node, file: string, found: Finder, implementation: boolean, cache: Expanded): Wide[] {
  const out: Wide[] = [];
  const seen = new Set<ts.Node>();
  const inShared = isShared(file);
  const expand = (d: Decl) => {
    if (seen.has(d.node)) return;
    seen.add(d.node);
    visit(d.node, d.file);
  };
  const via = (node: ts.Node, from: string, impl: boolean, at: ts.Node, prefix: string) => {
    const done = impl ? cache.implementation : cache.socket;
    let inner = done.get(node);
    if (!inner) {
      done.set(node, []);
      inner = wideIn(node, from, found, impl, cache);
      done.set(node, inner);
    }
    for (const w of inner) out.push({ at, what: prefix + w.what });
  };
  const unknown = (at: ts.Node, text: string) => out.push({ at, what: '认不出的 ' + text });
  const judgeOne = judge({ found, implementation, out, unknown, inShared, expand, via });
  /** 一个名字：先认类型参数和全局类型，再找声明；找不到的报认不出 */
  const resolve = (decls: () => Decl[], first: ts.Identifier, at: ts.Node, text: string) => {
    if (isTypeParameter(at, first.text) || importedFromCore(found, at.getSourceFile().fileName, first.text)) return;
    const list = decls();
    if (list.length) for (const d of list) judgeOne(d, at, text);
    else if (!GLOBAL_TYPES.has(text)) unknown(at, text);
  };
  const reference = (node: ts.TypeReferenceNode, at: string) => {
    const first = leftmost(node.typeName);
    if (!first) return;
    const text = node.typeName.getText();
    if (first.text === 'InstanceType' && ts.isIdentifier(node.typeName) && !found.local(at, 'InstanceType', new Set()).length)
      return out.push({ at: node, what: '类的实例 ' + node.getText() });
    if (ts.isIdentifier(node.typeName)) return resolve(() => found.local(at, first.text, new Set()), first, node, text);
    // a.B：a 是 import * as 的，找它出口里的 B；找不到时 a 是基础里的命名空间（toolKit）、认得的包（zod 的 z）才放过
    if (importedFromCore(found, at, first.text)) return;
    const member = found.annotated(at, node);
    if (member.length) return resolve(() => member, first, node, text);
    const left = found.local(at, first.text, new Set());
    const known = (d: Decl) => isCore(d.file) || (ts.isImportDeclaration(d.node) && ts.isStringLiteral(d.node.moduleSpecifier) && PACKAGES(d.node.moduleSpecifier.text));
    if (!left.length || !left.every(known)) unknown(node, text);
  };
  /** typeof 名字（含 typeof a.b.c，按最左边的 a 判）：import * as 的不点成员报整个模块，点了成员的找出口里的那个 */
  const typeQuery = (node: ts.TypeQueryNode, at: string) => {
    const first = leftmost(node.exprName);
    if (!first) return unknown(node, node.getText());
    const decls = found.local(at, first.text, new Set());
    const namespace = decls.find((d) => ts.isNamespaceImport(d.node));
    if (namespace && ts.isQualifiedName(node.exprName) && ts.isIdentifier(node.exprName.left)) {
      const from = namespace.node.parent.parent;
      const member = ts.isImportDeclaration(from) && ts.isStringLiteral(from.moduleSpecifier)
        ? found.exported(found.resolve(at, from.moduleSpecifier.text) ?? '', node.exprName.right.text) : [];
      return resolve(() => member, first, node, node.getText());
    }
    resolve(() => decls, first, node, node.getText());
  };
  const importType = (node: ts.ImportTypeNode, at: string) => {
    const spec = ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal) ? node.argument.literal.text : '';
    if (node.isTypeOf && !node.qualifier) return out.push({ at: node, what: '整个模块 ' + node.getText() });
    if (!spec.startsWith('.')) return PACKAGES(spec) ? undefined : unknown(node, node.getText());
    const decls = found.annotated(at, node);
    if (!decls.length) return unknown(node, node.getText());
    for (const d of decls) judgeOne(d, node, node.getText());
  };
  function visit(node: ts.Node, at: string) {
    if (ts.isTypeReferenceNode(node)) reference(node, at);
    else if (ts.isTypeQueryNode(node)) typeQuery(node, at);
    else if (ts.isImportTypeNode(node)) importType(node, at);
    else if (ts.isExpressionWithTypeArguments(node)) {
      const first = leftmost(node.expression);
      if (first) resolve(() => found.local(at, first.text, new Set()), first, node, node.expression.getText());
    }
    // 类型参数的名字、点出来的成员名不是引用；import('…').X 的 X 上面已经认过
    if (ts.isTypeQueryNode(node) || ts.isImportTypeNode(node) || ts.isTypeReferenceNode(node)) {
      for (const arg of node.typeArguments ?? []) visit(arg, at);
      return;
    }
    ts.forEachChild(node, (child) => visit(child, at));
  }
  visit(root, file);
  return out;
}

/** 插座文件里每个 type、interface 声明里认不出、露出整个服务的写法 */
export function wideSocketFileViolations(input: SourceInput & { files: string[] }, familyOf: (f: string) => string): Violation[] {
  const found = finder(input);
  const cache = newExpanded();
  return input.files.filter(isSocketPath).flatMap((file) =>
    found.source(file).statements.filter(isTypeDecl).flatMap((n) => wideIn(n, file, found, false, cache).map((w) => ({
      module: familyOf(file), file, line: nodeLine(w.at),
      what: '插座 ' + typeNameOf(n) + ' 露出了整个服务：' + w.what + '；插座类型写成窄形状，只用插座文件、shared/、基础里的形状、' +
        '别家的插座类型和插座值（不是给装配的）、登记过的全局类型和包（zod、node:），只露使用方真在用的成员' + SEE,
    }))));
}

/** 插座值标注时填的类型参数里认不出、露出整个服务的写法（标注的插座类型是给装配的，自己的类型参数不查） */
export function wideTypeArgumentViolations(input: SourceInput & { files: string[] }, values: SocketValueAt[], familyOf: (f: string) => string): Violation[] {
  const found = finder(input);
  const cache = newExpanded();
  return values.filter((v) => !isForAppType(v.type)).flatMap((v) =>
    found.exported(v.exit, v.name).flatMap((d) => {
      const type = ts.isVariableDeclaration(d.node) ? d.node.type : undefined;
      const args = type && ts.isTypeReferenceNode(type) ? type.typeArguments ?? [] : [];
      return args.flatMap((arg) => wideIn(arg, d.file, found, true, cache)).map((w) => ({
        module: familyOf(d.file), file: d.file, line: lineOf(d),
        what: '插座值 ' + v.name + ' 标注时填的类型参数露出了整个服务：' + w.what + '（' + w.at.getSourceFile().fileName + ':' + nodeLine(w.at) +
          '）；类型参数只填插座文件、shared/、基础里的窄形状或别家的插座值（不是给装配的），只露使用方真在用的成员' + SEE,
      }));
    }));
}

/**
 * 业务模块（基础以外）shared/ 里不写类（类声明、类表达式都算）：上面认 shared/ 的值和函数靠这条，
 * 共用层只放形状、常量和纯函数，类放 server/ 或 web/。没写 class 字样的文件不解析（关键字写成转义的过不了类型检查，有 \u 的也解析）
 */
export function sharedClassViolations(input: SourceInput & { files: string[] }, familyOf: (f: string) => string): Violation[] {
  const found = finder(input);
  return input.files.filter((f) => isShared(f) && !isCore(f) && /\bclass\b|\\u/.test(input.read(f))).flatMap((file) => {
    const out: Violation[] = [];
    const visit = (n: ts.Node) => {
      if (ts.isClassDeclaration(n) || ts.isClassExpression(n))
        out.push({
          module: familyOf(file), file, line: nodeLine(n),
          what: '业务模块 shared/ 里写了类 ' + (n.name?.text ?? '（类表达式）') + '：共用层只放形状、常量和纯函数，类放 server/ 或 web/' +
            '（插座检查认 shared/ 的值和函数，靠的就是这里没有类）' + SEE,
        });
      ts.forEachChild(n, visit);
    };
    visit(found.source(file));
    return out;
  });
}
