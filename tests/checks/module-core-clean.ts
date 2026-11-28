// 基础不放业务（检查名 core-clean）：查 server/core/ 和 shared/core/（含 server/core/schema/）里的业务表名和业务结构。
// - 拦什么：字符串、模板文字段、对象键里按整词出现的非基础表名；导出的 type、interface、zod 结构、const、function、class、enum
//   名字按驼峰和下划线拆词后含别的模块名词；导出的 type、interface、zod 对象结构（含经本地别名、嵌套、数组、pick/omit、export default 组成的）里字段名含别的模块名词。
// - 为什么：基础是所有模块都依赖的最底层，放进业务表名或业务结构会让全项目被迫跟着业务一起变。
// - 被拦了先想什么办法：把业务结构搬回所属模块，把写死的表名或映射改成由业务模块往基础登记；确认不是业务含义的误报，
//   再登记进本文件的 notBusiness 并写明原因。
// - 例外登记在哪：本文件的 notBusiness（过期就让检查失败）；历史存量记在 module-baseline/core-clean.json，只许变小。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { finalModuleOf, tableOwner, tableOwners, tablePrefixOwners } from './module-map.js';
import { files, isCode, scriptKind } from './module-refs.js';

export const CORE_DIRS = ['server/core', 'shared/core'] as const;

/** 别的模块的名词（一个模块一组，空格分开；自动同时认常见英语复数） */
export const businessNouns: { module: string; words: string }[] = [
  { module: '客户产品订单', words: 'customer product order site mark' },
  { module: '采购库存', words: 'supplier purchase stock warehouse' },
  { module: '单据流转', words: 'arrival delivery production flow' },
  { module: '收件箱', words: 'inbox bot' },
  { module: '识别导入', words: 'recognition' },
  { module: '财务', words: 'finance voucher' },
  { module: '助手', words: 'assistant' },
  { module: '账号', words: 'account login password' },
  { module: 'AI接入', words: 'prompt deepseek' },
];

/** 确认不是业务含义的误报清单：逐条写原因，过期（已经不再命中）检查失败；field 只放行该字段，不放行整个结构 */
export type NotBusiness = { file: string; kind: '表名' | '结构'; name: string; field?: string; why: string };
export const notBusiness: NotBusiness[] = [
  {
    file: 'server/core/http/assistant-approval.ts',
    kind: '结构',
    name: 'reviewedAssistantGrant',
    why: '确认卡片的凭据由基础签发，助手（server/assistant/tools/records-save.ts）和数据管理（server/admin/managed-save.ts）调它签发；业务模块不能往上用助手，只能放在基础',
  },
  {
    file: 'server/core/http/assistant-approval.ts',
    kind: '结构',
    name: 'validAssistantGrant',
    why: '业务服务（如 server/orders/service.ts）用它验凭据；业务模块不能往上用助手，只能放在基础',
  },
  {
    file: 'server/core/http/permissions.ts',
    kind: '结构',
    name: 'requireSuperAdminAccount',
    why: '基础的权限规则（各模块都要用），名字里的 Account 只是和“超级模式”区分，不是账号模块的东西',
  },
  {
    file: 'server/core/records/deletion-rules.ts',
    kind: '结构',
    name: 'DeletionContext',
    field: 'mark',
    why: '删除上下文里的请求标记对象，不是产品唛头',
  },
  {
    file: 'server/core/records/deletion-rules.ts',
    kind: '结构',
    name: 'DeletionPlanner',
    field: 'order',
    why: '删除规划器的执行先后顺序，不是业务订单',
  },
  ...['ProblemEntry', 'ProblemFilter'].map((name) => ({
    file: 'server/core/diagnostics/problem-log.ts',
    kind: '结构' as const,
    name,
    field: 'account',
    why: '出错记录（归基础）里记的操作人名字，只是一段文字，不是账号模块的结构',
  })),
  {
    file: 'server/core/http/request-auth.ts',
    kind: '结构',
    name: 'RequestAuth',
    field: 'verifyPassword',
    why: '请求身份接口由基础定义、装配把账号的实现传进来（低层定义接口、高层登记）',
  },
];

const pluralForm = (w: string) =>
  w.endsWith('y') && !/[aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : /(?:s|x|z|ch|sh)$/.test(w) ? w + 'es' : w + 's';

const nounOwner = new Map<string, string>(
  businessNouns.flatMap(({ module, words }) => words.split(' ').flatMap((w): [string, string][] => [[w, module], [pluralForm(w), module]])),
);
const exactTables = new Set(tableOwners.flatMap((o) => o.tables.split(' ')));
const tablePrefixes = tablePrefixOwners.map((o) => o.prefix);

/** 终态主人不是基础的表名返回主人模块名，否则返回 undefined；裸前缀本身不算表名 */
function nonCoreTableOwner(word: string): string | undefined {
  const lower = word.toLowerCase();
  if (!exactTables.has(lower) && !tablePrefixes.some((p) => lower.startsWith(p) && lower.length > p.length)) return undefined;
  const owner = tableOwner(lower, 'final');
  return owner && owner !== '基础' ? owner : undefined;
}

/** 名字按驼峰和下划线拆成小写词 */
export const splitWords = (name: string): string[] =>
  name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((w) => w.toLowerCase());

const ownerByNoun = (name: string): string | undefined => splitWords(name).map((w) => nounOwner.get(w)).find((m): m is string => m !== undefined);
const lineAt = (source: ts.SourceFile, pos: number) => source.getLineAndCharacterOfPosition(pos).line + 1;

const isTextLiteral = (n: ts.Node) =>
  ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n);

/** import / export ... from / import('...') 的模块路径，不是业务表名 */
function isModuleSpecifier(n: ts.Node): boolean {
  const p = n.parent;
  if ((ts.isImportDeclaration(p) || ts.isExportDeclaration(p)) && p.moduleSpecifier === n) return true;
  if (ts.isLiteralTypeNode(p) && ts.isImportTypeNode(p.parent) && p.parent.argument === p) return true;
  return ts.isCallExpression(p) && p.expression.kind === ts.SyntaxKind.ImportKeyword && p.arguments[0] === n;
}

/** 去掉字符串/模板段定界符，并把反斜杠转义换成等长空白（保留换行数），让每个词的索引直接对应源码偏移 */
function literalBody(n: ts.Node, source: ts.SourceFile) {
  const raw = n.getText(source);
  const body = raw.slice(1, raw.length - (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) ? 2 : 1));
  return {
    bodyStart: n.getStart(source) + 1,
    clean: body.replace(/\\(?:\r\n|[\s\S])/g, (m) => (m.endsWith('\n') ? ' \n' : ' '.repeat(m.length))),
  };
}

/** 对象字面量或对象类型的标识符键（字符串键已在字符串分支里扫过，不重复算） */
function objectKeyIdentifier(n: ts.Node): ts.Identifier | undefined {
  if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n) || ts.isPropertySignature(n))
    return ts.isIdentifier(n.name) ? n.name : undefined;
  const member = ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n);
  return member && ts.isObjectLiteralExpression(n.parent) && ts.isIdentifier(n.name) ? n.name : undefined;
}

// ---- 结构字段提取（type / interface / zod 对象结构，含本地别名、嵌套、pick/omit、默认导出） ----

type FieldRef = { decl: string; field: string; owner: string; top?: string };
const ZOD_OBJECT_METHODS = new Set(['object', 'strictObject', 'looseObject', 'extend']);
const ZOD_WRAP_METHODS = new Set([
  'array', 'optional', 'nullable', 'nullish', 'default', 'prefault', 'catch', 'readonly',
  'refine', 'superRefine', 'transform', 'preprocess', 'pipe', 'describe', 'meta', 'brand',
  'partial', 'required', 'deepPartial', 'passthrough', 'strict', 'strip', 'catchall',
  'merge', 'and', 'or', 'union', 'discriminatedUnion', 'intersection', 'tuple', 'record', 'lazy', 'check', 'overwrite',
]);
const propNameText = (name: ts.PropertyName): string | undefined =>
  ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) ? name.text : undefined;
const unwrapExpr = (e: ts.Expression): ts.Expression =>
  ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) ? unwrapExpr(e.expression) : e;

type Symbols = { types: Map<string, ts.TypeAliasDeclaration | ts.InterfaceDeclaration>; vars: Map<string, ts.Expression>; funcs: Set<string> };

function collectSymbols(source: ts.SourceFile): Symbols {
  const types = new Map<string, ts.TypeAliasDeclaration | ts.InterfaceDeclaration>();
  const vars = new Map<string, ts.Expression>();
  const funcs = new Set<string>();
  for (const stmt of source.statements) {
    if (ts.isTypeAliasDeclaration(stmt) || ts.isInterfaceDeclaration(stmt)) types.set(stmt.name.text, stmt);
    else if (ts.isFunctionDeclaration(stmt) && stmt.name) funcs.add(stmt.name.text);
    else if (ts.isVariableStatement(stmt))
      for (const d of stmt.declarationList.declarations) if (ts.isIdentifier(d.name) && d.initializer) vars.set(d.name.text, d.initializer);
  }
  return { types, vars, funcs };
}

function isZodExpr(raw: ts.Expression, s: Symbols, seen = new Set<string>()): boolean {
  const e = unwrapExpr(raw);
  if (ts.isIdentifier(e)) {
    if (e.text === 'z') return true;
    if (seen.has(e.text)) return false;
    seen.add(e.text);
    const init = s.vars.get(e.text);
    return init ? isZodExpr(init, s, seen) : false;
  }
  if (ts.isPropertyAccessExpression(e)) return isZodExpr(e.expression, s, seen);
  if (!ts.isCallExpression(e)) return false;
  if (isZodExpr(e.expression, s, seen)) return true;
  const fn = ts.isIdentifier(e.expression) && (s.funcs.has(e.expression.text) || s.vars.has(e.expression.text));
  return fn && e.arguments.some((a) => isZodExpr(a, s, new Set(seen)));
}

function pushField(out: FieldRef[], decl: string, field: string, top?: string) {
  const owner = ownerByNoun(field);
  if (owner) out.push({ decl, field, owner, top });
}

/** 从 .pick({...}) / .omit({...}) 的参数对象提取值为真的键集合；看不出时返回 undefined */
function maskKeys(raw: ts.Expression, s: Symbols, seen = new Set<string>()): Set<string> | undefined {
  const e = unwrapExpr(raw);
  if (ts.isIdentifier(e)) {
    if (seen.has(e.text)) return undefined;
    seen.add(e.text);
    const init = s.vars.get(e.text);
    return init ? maskKeys(init, s, seen) : undefined;
  }
  if (!ts.isObjectLiteralExpression(e)) return undefined;
  const keys = new Set<string>();
  for (const p of e.properties) {
    if (ts.isPropertyAssignment(p)) {
      const k = propNameText(p.name);
      if (!k) return undefined;
      if (unwrapExpr(p.initializer).kind !== ts.SyntaxKind.FalseKeyword) keys.add(k);
    } else if (ts.isShorthandPropertyAssignment(p)) keys.add(p.name.text);
    else if (ts.isSpreadAssignment(p)) {
      const sub = maskKeys(p.expression, s, seen);
      if (!sub) return undefined;
      for (const k of sub) keys.add(k);
    } else return undefined;
  }
  return keys;
}

/** 从 Pick<T, 'a' | 'b'> / Omit<T, 'a'> 的键类型提取字符串字面量集合 */
function typeLiteralKeys(n: ts.TypeNode): Set<string> | undefined {
  if (ts.isParenthesizedTypeNode(n)) return typeLiteralKeys(n.type);
  if (ts.isLiteralTypeNode(n) && ts.isStringLiteral(n.literal)) return new Set([n.literal.text]);
  if (!ts.isUnionTypeNode(n)) return undefined;
  const keys = new Set<string>();
  for (const t of n.types) {
    const sub = typeLiteralKeys(t);
    if (!sub) return undefined;
    for (const k of sub) keys.add(k);
  }
  return keys;
}

function applyPickOmit(out: FieldRef[], method: 'pick' | 'omit', keys: Set<string> | undefined, decl: string): FieldRef[] {
  if (!keys) return out;
  if (method === 'omit') return out.filter((r) => r.top === undefined || !keys.has(r.top));
  const kept = out.filter((r) => r.top !== undefined && keys.has(r.top));
  for (const k of keys) if (!kept.some((r) => r.top === k && r.field === k)) pushField(kept, decl, k, k);
  return kept;
}

/** 从 zod 对象/嵌套/别名表达式收集命中的业务字段 */
function zodFieldWalker(s: Symbols) {
  const fromShape = (raw: ts.Expression, decl: string, seen: Set<string>): FieldRef[] => {
    const e = unwrapExpr(raw);
    if (ts.isIdentifier(e)) {
      if (seen.has('shape:' + e.text)) return [];
      seen.add('shape:' + e.text);
      const init = s.vars.get(e.text);
      return init ? fromShape(init, e.text, seen) : [];
    }
    if (!ts.isObjectLiteralExpression(e)) return [];
    const out: FieldRef[] = [];
    for (const p of e.properties) {
      if (ts.isPropertyAssignment(p)) {
        const k = propNameText(p.name);
        if (k) pushField(out, decl, k, k);
        for (const r of fromZod(p.initializer, decl, seen)) out.push(k ? { ...r, top: k } : r);
      } else if (ts.isShorthandPropertyAssignment(p)) pushField(out, decl, p.name.text, p.name.text);
      else if (ts.isSpreadAssignment(p)) out.push(...fromShape(p.expression, decl, seen));
    }
    return out;
  };
  const fromCall = (e: ts.CallExpression, decl: string, seen: Set<string>): FieldRef[] => {
    if (!ts.isPropertyAccessExpression(e.expression))
      return ts.isIdentifier(e.expression) ? e.arguments.flatMap((a) => fromZod(a, decl, seen)) : [];
    const m = e.expression.name.text;
    const out = fromZod(e.expression.expression, decl, seen);
    if ((m === 'pick' || m === 'omit') && e.arguments[0]) return applyPickOmit(out, m, maskKeys(e.arguments[0], s), decl);
    if (ZOD_OBJECT_METHODS.has(m) && e.arguments[0]) out.push(...fromShape(e.arguments[0], decl, seen));
    else if (ZOD_WRAP_METHODS.has(m)) for (const a of e.arguments) out.push(...fromZod(a, decl, seen));
    return out;
  };
  const fromZod = (raw: ts.Expression, decl: string, seen: Set<string>): FieldRef[] => {
    const e = unwrapExpr(raw);
    if (ts.isIdentifier(e)) {
      if (seen.has('var:' + e.text)) return [];
      seen.add('var:' + e.text);
      const init = s.vars.get(e.text);
      return init ? fromZod(init, e.text, seen) : [];
    }
    if (ts.isArrayLiteralExpression(e)) return e.elements.flatMap((el) => fromZod(el, decl, seen));
    if ((ts.isArrowFunction(e) || ts.isFunctionExpression(e)) && !ts.isBlock(e.body)) return fromZod(e.body, decl, seen);
    return ts.isCallExpression(e) ? fromCall(e, decl, seen) : [];
  };
  return { fromZod, fromShape };
}

/** 从 type / interface（含本地别名、继承、Pick/Omit、typeof zod）收集命中的业务字段 */
function typeFieldWalker(s: Symbols, fromZod: (raw: ts.Expression, decl: string, seen: Set<string>) => FieldRef[]) {
  const fromMembers = (members: ts.NodeArray<ts.TypeElement>, decl: string, seen: Set<string>): FieldRef[] => {
    const out: FieldRef[] = [];
    for (const m of members) {
      if (ts.isPropertySignature(m)) {
        const k = propNameText(m.name);
        if (k) pushField(out, decl, k, k);
        if (m.type) for (const r of fromType(m.type, decl, seen)) out.push(k ? { ...r, top: k } : r);
      } else if (ts.isMethodSignature(m)) {
        const k = propNameText(m.name);
        if (k) pushField(out, decl, k, k);
      }
    }
    return out;
  };
  const fromTypeDecl = (d: ts.TypeAliasDeclaration | ts.InterfaceDeclaration, seen: Set<string>): FieldRef[] => {
    if (ts.isTypeAliasDeclaration(d)) return fromType(d.type, d.name.text, seen);
    const base = (d.heritageClauses ?? []).flatMap((hc) =>
      hc.types.flatMap((expr) => {
        if (!ts.isIdentifier(expr.expression) || seen.has('type:' + expr.expression.text)) return [];
        seen.add('type:' + expr.expression.text);
        const target = s.types.get(expr.expression.text);
        return target ? fromTypeDecl(target, seen) : [];
      }),
    );
    return [...base, ...fromMembers(d.members, d.name.text, seen)];
  };
  const fromTypeRef = (n: ts.TypeReferenceNode, decl: string, seen: Set<string>): FieldRef[] => {
    const id = ts.isIdentifier(n.typeName) ? n.typeName.text : undefined;
    if ((id === 'Pick' || id === 'Omit') && n.typeArguments && n.typeArguments.length >= 2)
      return applyPickOmit(fromType(n.typeArguments[0], decl, seen), id === 'Pick' ? 'pick' : 'omit', typeLiteralKeys(n.typeArguments[1]), decl);
    const ref = id && !seen.has('type:' + id) ? s.types.get(id) : undefined;
    if (ref && id) seen.add('type:' + id);
    return [...(ref ? fromTypeDecl(ref, seen) : []), ...(n.typeArguments ?? []).flatMap((ta) => fromType(ta, decl, seen))];
  };
  const fromTypeQuery = (n: ts.TypeQueryNode, seen: Set<string>): FieldRef[] => {
    if (!ts.isIdentifier(n.exprName) || seen.has('var:' + n.exprName.text)) return [];
    seen.add('var:' + n.exprName.text);
    const init = s.vars.get(n.exprName.text);
    return init && isZodExpr(init, s) ? fromZod(init, n.exprName.text, seen) : [];
  };
  const fromType = (n: ts.TypeNode, decl: string, seen: Set<string>): FieldRef[] => {
    if (ts.isTypeLiteralNode(n)) return fromMembers(n.members, decl, seen);
    if (ts.isIntersectionTypeNode(n) || ts.isUnionTypeNode(n)) return n.types.flatMap((t) => fromType(t, decl, seen));
    if (ts.isParenthesizedTypeNode(n)) return fromType(n.type, decl, seen);
    if (ts.isArrayTypeNode(n)) return fromType(n.elementType, decl, seen);
    if (ts.isTypeOperatorNode(n)) return n.operator === ts.SyntaxKind.KeyOfKeyword ? [] : fromType(n.type, decl, seen);
    if (ts.isTupleTypeNode(n)) return n.elements.flatMap((el) => fromType(ts.isNamedTupleMember(el) ? el.type : el, decl, seen));
    if (ts.isMappedTypeNode(n)) return n.type ? fromType(n.type, decl, seen) : [];
    if (ts.isTypeReferenceNode(n)) return fromTypeRef(n, decl, seen);
    return ts.isTypeQueryNode(n) ? fromTypeQuery(n, seen) : [];
  };
  return { fromTypeDecl, fromType };
}

function fieldExtractor(s: Symbols) {
  const { fromZod, fromShape } = zodFieldWalker(s);
  const { fromTypeDecl, fromType } = typeFieldWalker(s, fromZod);
  const fromNamed = (localName: string): FieldRef[] => {
    const typeDecl = s.types.get(localName);
    if (typeDecl) return fromTypeDecl(typeDecl, new Set(['type:' + localName]));
    const init = s.vars.get(localName);
    return init && isZodExpr(init, s) ? fromZod(init, localName, new Set(['var:' + localName])) : [];
  };
  const fromExpr = (expr: ts.Expression): FieldRef[] => {
    const out: FieldRef[] = [];
    let cur = expr;
    while (ts.isParenthesizedExpression(cur) || ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) {
      if (ts.isAsExpression(cur) || ts.isSatisfiesExpression(cur)) out.push(...fromType(cur.type, 'default', new Set()));
      cur = cur.expression;
    }
    if (isZodExpr(cur, s)) out.push(...fromZod(cur, 'default', new Set()));
    else if (ts.isObjectLiteralExpression(cur)) out.push(...fromShape(cur, 'default', new Set()));
    return out;
  };
  return { fromNamed, fromExpr };
}

// ---- 单文件与全项目扫描 ----

type ExportEntry = { name: string; localName?: string; expr?: ts.Expression; pos: number };
type ScanCtx = { file: string; source: ts.SourceFile; moduleName: string; ignored: readonly NotBusiness[]; used: Set<NotBusiness> };

const boundIds = (name: ts.BindingName): ts.Identifier[] =>
  ts.isIdentifier(name) ? [name] : name.elements.flatMap((e) => (ts.isBindingElement(e) ? boundIds(e.name) : []));
const hasExport = (n: ts.Statement) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** 本文件声明并导出的名字（含本地 export { a }、改名重导出、export default 表达式）；原样转发的重导出由源头定义文件报 */
function exportedEntries(n: ts.Statement, source: ts.SourceFile): ExportEntry[] {
  if (ts.isExportAssignment(n) && !n.isExportEquals) {
    const unwrapped = unwrapExpr(n.expression);
    return [{ name: 'default', localName: ts.isIdentifier(unwrapped) ? unwrapped.text : undefined, expr: n.expression, pos: n.getStart(source) }];
  }
  if (hasExport(n)) {
    if (ts.isVariableStatement(n))
      return n.declarationList.declarations.flatMap((d) =>
        boundIds(d.name).map((id) => ({ name: id.text, localName: id.text, pos: id.getStart(source) })),
      );
    const named =
      ts.isTypeAliasDeclaration(n) || ts.isInterfaceDeclaration(n) || ts.isFunctionDeclaration(n) ||
      ts.isClassDeclaration(n) || ts.isEnumDeclaration(n);
    return named && n.name ? [{ name: n.name.text, localName: n.name.text, pos: n.name.getStart(source) }] : [];
  }
  if (!ts.isExportDeclaration(n) || !n.exportClause || !ts.isNamedExports(n.exportClause)) return [];
  if (!n.moduleSpecifier)
    return n.exportClause.elements.map((e) => ({ name: e.name.text, localName: (e.propertyName ?? e.name).text, pos: e.name.getStart(source) }));
  return n.exportClause.elements
    .filter((e) => e.propertyName && e.propertyName.text !== e.name.text)
    .map((e) => ({ name: e.name.text, pos: e.name.getStart(source) }));
}

function tableHitsInSource(c: ScanCtx): Violation[] {
  const out: Violation[] = [];
  const pushWords = (text: string, baseOffset: number) => {
    for (const m of text.matchAll(/[A-Za-z0-9_]+/g)) {
      const owner = nonCoreTableOwner(m[0]);
      if (!owner) continue;
      const lower = m[0].toLowerCase();
      const skip = c.ignored.find((item) => item.file === c.file && item.kind === '表名' && item.name === lower);
      if (skip) c.used.add(skip);
      else out.push({ module: c.moduleName, file: c.file, line: lineAt(c.source, baseOffset + (m.index ?? 0)), what: '表名 ' + lower + '（' + owner + '）' });
    }
  };
  const visit = (n: ts.Node) => {
    if (isTextLiteral(n) && !isModuleSpecifier(n)) {
      const { bodyStart, clean } = literalBody(n, c.source);
      pushWords(clean, bodyStart);
    } else {
      const key = objectKeyIdentifier(n);
      if (key) pushWords(key.text, key.getStart(c.source));
    }
    ts.forEachChild(n, visit);
  };
  visit(c.source);
  return out;
}

function ownerFromFields(c: ScanCtx, exportName: string, fields: FieldRef[]): string | undefined {
  let firstOwner: string | undefined;
  for (const ref of fields) {
    const skip = c.ignored.find(
      (i) => i.file === c.file && i.kind === '结构' && i.field === ref.field && (i.name === exportName || i.name === ref.decl),
    );
    if (skip) c.used.add(skip);
    else if (!firstOwner) firstOwner = ref.owner;
  }
  return firstOwner;
}

function structureHitsInSource(c: ScanCtx): Violation[] {
  const { fromNamed, fromExpr } = fieldExtractor(collectSymbols(c.source));
  const seen = new Set<string>();
  const out: Violation[] = [];
  for (const stmt of c.source.statements) {
    for (const entry of exportedEntries(stmt, c.source)) {
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      const nameOwner = ownerByNoun(entry.name) ?? (entry.name === 'default' && entry.localName ? ownerByNoun(entry.localName) : undefined);
      const skip = nameOwner ? c.ignored.find((i) => i.file === c.file && i.kind === '结构' && i.name === entry.name && !i.field) : undefined;
      if (skip) c.used.add(skip);
      const fields = entry.expr ? fromExpr(entry.expr) : entry.localName ? fromNamed(entry.localName) : [];
      const owner = nameOwner && !skip ? nameOwner : ownerFromFields(c, entry.name, fields);
      if (owner) out.push({ module: c.moduleName, file: c.file, line: lineAt(c.source, entry.pos), what: '结构 ' + entry.name + '（' + owner + '）' });
    }
  }
  return out;
}

const byPlace = (a: Violation, b: Violation) => a.file.localeCompare(b.file) || a.line - b.line || a.what.localeCompare(b.what);

function analyzeFile(file: string, text: string, ignored: readonly NotBusiness[]) {
  const ctx: ScanCtx = {
    file,
    source: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file)),
    moduleName: finalModuleOf(file)?.name ?? '基础',
    ignored,
    used: new Set(),
  };
  return { violations: [...tableHitsInSource(ctx), ...structureHitsInSource(ctx)].sort(byPlace), used: ctx.used };
}

/** 纯函数：检查单个基础源码文件，输出全部不合规项 */
export function coreCleanInFile(file: string, text: string, ignored: readonly NotBusiness[] = notBusiness): Violation[] {
  return analyzeFile(file, text, ignored).violations;
}

/** 检查一组文件，返回全部不合规项和已经不再命中的过期 notBusiness 项 */
export function scanCoreClean(
  entries: readonly { file: string; text: string }[],
  ignored: readonly NotBusiness[] = notBusiness,
): { violations: Violation[]; stale: NotBusiness[] } {
  const used = new Set<NotBusiness>();
  const violations: Violation[] = [];
  for (const { file, text } of entries) {
    const res = analyzeFile(file, text, ignored);
    violations.push(...res.violations);
    for (const item of res.used) used.add(item);
  }
  return { violations: violations.sort(byPlace), stale: ignored.filter((item) => !used.has(item)) };
}

/** 要检查的全部基础源码文件（server/core/ 和 shared/core/，含 server/core/schema/） */
export const coreFiles = () => CORE_DIRS.flatMap(files).filter(isCode).sort();

/** 扫描全项目的基础源码 */
export const projectCoreClean = (ignored: readonly NotBusiness[] = notBusiness) =>
  scanCoreClean(coreFiles().map((file) => ({ file, text: readFileSync(file, 'utf8') })), ignored);

/** 全项目的违规清单（基线比对和 modules:baseline 脚本用） */
export const coreCleanViolations = (): Violation[] => projectCoreClean().violations;
