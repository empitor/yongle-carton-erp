// 接口表里的键：服务端按接口表注册路由的 route<表>(…) 用到的每张表（类型实参），用 TypeScript 类型信息展开成键
// （交叉、Pick、按种类映射出来的键都算到，不靠正则扫源码）。给 api-tables.test.ts 比对服务端真挂的地址、
// 给 scripts/docs-gen/api-doc.ts 生成接口总表。不是测试文件本身：只导出函数。建一次类型程序约 2.5 秒，同一进程里只建一次。
import ts from 'typescript';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import { all, isServerPath } from './module-refs.js';
import { apiCompilerOptions } from './module-api-syntax.js';
import type { ServerRouteEntry } from './server-routes.js';

/** 按接口表注册路由的那个函数所在的文件 */
const REGISTRAR = 'modules/core/server/http/route.ts';
/** ApiFile 的标记（它唯一的属性）声明在这里：类型里有它就是文件的原始字节 */
const API_TABLE = 'modules/core/shared/api-table.ts';
const KEY = /^(GET|POST|PUT|PATCH|DELETE) (\/[^?\s]*)(\?\S*)?$/;
const FIELDS = ['query', 'body', 'headers', 'response', 'events'] as const;
const abs = (f: string) => resolvePath(f).replace(/\\/g, '/');
const rel = (f: string) => abs(f).replace(abs('.') + '/', '');
const fileOf = (node: ts.Node) => rel(node.getSourceFile().fileName);
/** 写成一行；按类型写出来的，别的文件的类型去掉 import("…") 前缀只留名字 */
const oneLine = (text: string) =>
  text
    .replace(/import\("[^"]*"\)\./g, '')
    .replace(/\s+/g, ' ')
    .replace(/;? }/g, ' }')
    .replace(/<\s+/g, '<')
    .replace(/\s+>/g, '>');

/** 表里的一个键 */
export type TableEntry = {
  key: string;
  method: string;
  /** 键里的地址（不带 ? 后面的） */
  path: string;
  /** 表（route<…> 里写的类型）和它声明在哪个文件 */
  table: string;
  declaredIn: string;
  /** 每一栏的类型，照表里写的抄（见 fieldsOf；没写的是 undefined） */
  query?: string;
  body?: string;
  headers?: string;
  response: string;
  events?: string;
  /** 种类：json、file（回文件）、upload（收原始字节）、events（回事件流），判法和 ApiKeyOf 一样 */
  kind: 'json' | 'file' | 'upload' | 'events';
};

/** 键里的地址按服务端路由的写法规范化：去掉 ? 后面的（同一地址按查询参数分的形状）、变量段写成 :id */
export const comparablePath = (path: string) => path.split('?')[0].replace(/\/:[^/]+/g, '/:id');
const keyOf = (method: string, path: string) => method + ' ' + comparablePath(path);

/** 服务端真挂的一条路由（tests/checks/server-routes.ts 的 serverRouteList 一项） */
type MountedRoute = Pick<ServerRouteEntry, 'method' | 'path' | 'full' | 'file' | 'viaTable' | 'odd'>;
const HOW = '写进本模块 shared/ 的接口表，服务端用 route<表>() 的 on、on.file、on.stream、on.upload 注册';
/**
 * 不在接口表里的地址：地址不是文字（正则）、带通配符、不在 /api 下、没经 route() 注册、
 * 经 route() 注册了但挂的位置和表里的键对不上
 */
export function offTableRoutes(routes: MountedRoute[], entries: Pick<TableEntry, 'method' | 'path'>[]) {
  const keys = new Set(entries.map((e) => keyOf(e.method, e.path)));
  return routes.flatMap((r) => {
    const at = r.method + ' ' + r.full + '（' + (r.file || '注册它的文件认不出') + '）：';
    if (r.odd) return [at + '地址（或它挂的位置）不是文字，是 ' + r.odd + '，对不上接口表。地址写成文字，' + HOW];
    if (r.full.includes('*')) return [at + '地址带通配符 *，对不上接口表。一个地址一个键，' + HOW];
    if (!r.full.startsWith('/api/')) return [at + '地址不在 /api 下。接口都挂在 /api 下，' + HOW];
    if (!r.viaTable) return [at + '没经 route() 注册。' + HOW];
    if (!keys.has(keyOf(r.method, r.path)))
      return [at + '经 route() 注册了，但接口表里没有这个地址：挂载位置（app.use 的地址）和 route() 的第二个参数对不上'];
    return [];
  });
}
/** 登记过的一处中间件：挂在哪（完整位置）、哪个文件挂的、挂了几个、做什么；有构建好的页面时多挂的写 upTo */
export type Middleware = { at: string; file: string; count: number; upTo?: number; does: string };
const HANDLER_HOW =
  '回答业务的写成接口表的键、用 route() 注册；子路由器直接 use，不要包一层函数；' +
  '真是只做前置或出错处理的中间件（缓存头、权限关卡、记栏目叫法、出错转换），登记进 api-tables.test.ts 的 middlewares、写明做什么';
/**
 * use 挂的不是路由器的处理函数（tests/checks/server-routes.ts 的 serverHandlerList）和登记的中间件逐处对：
 * 多出来的（直接回答的、包了一层的子路由器、新加没登记的中间件）、挂的位置不是文字的、登记了却没挂的都报
 */
export function unlistedHandlers(handlers: { full: string; file: string; odd?: string }[], registered: Middleware[]) {
  const where = (at: string, file: string) => at + '（' + (file || '挂它的文件认不出') + '）';
  const have = new Map<string, number>();
  for (const h of handlers) have.set(where(h.full, h.file), (have.get(where(h.full, h.file)) ?? 0) + 1);
  const odd = handlers.filter((h) => h.odd).map((h) => where(h.full, h.file) + '：use 挂的位置不是文字，是 ' + h.odd + '。' + HANDLER_HOW);
  const listed = new Map(registered.map((m) => [where(m.at, m.file), m]));
  const extra = [...have].flatMap(([at, n]) => {
    const m = listed.get(at);
    if (!m) return [at + '：use 挂了 ' + n + ' 个不是路由器的处理函数，没登记。' + HANDLER_HOW];
    return n > (m.upTo ?? m.count) ? [at + '：use 挂了 ' + n + ' 个不是路由器的处理函数，登记的是 ' + m.count + ' 个。' + HANDLER_HOW] : [];
  });
  const missing = [...listed]
    .filter(([at, m]) => (have.get(at) ?? 0) < m.count)
    .map(([at, m]) => at + '：登记了 ' + m.count + ' 个中间件，只挂了 ' + (have.get(at) ?? 0) + ' 个。改了位置或删了就改、删这条登记');
  return [...odd, ...extra, ...missing];
}

/** 表里有、服务端没挂的键 */
export function unservedKeys(routes: Pick<MountedRoute, 'method' | 'path'>[], entries: TableEntry[]) {
  const served = new Set(routes.map((r) => keyOf(r.method, r.path)));
  return entries
    .filter((e) => !served.has(keyOf(e.method, e.path)))
    .map((e) => e.key + '（' + e.table + '，' + e.declaredIn + '）：表里有、服务端没挂。删掉这条，或在服务端按它注册');
}

/** 名字顺着 import 找到的声明 */
function declarationOf(checker: ts.TypeChecker, name: ts.Node) {
  let symbol = checker.getSymbolAtLocation(name);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol?.declarations?.[0];
}

/**
 * 表里按种类映射出来的键（[A in X as `POST /orders/:id/${A}`]: {…}）：这些键没有逐条的写法，照映射的那一段写法抄；
 * dir 是写它的模块的 shared/，pattern 认键，param 是映射变量（写法里用到它的那栏按类型写出来）
 */
type MappedTemplate = { dir: string; pattern: RegExp; literal: ts.TypeLiteralNode; param: string };
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function mappedTemplates(program: ts.Program): MappedTemplate[] {
  const out: MappedTemplate[] = [];
  for (const source of program.getSourceFiles()) {
    const file = rel(source.fileName);
    if (!/^modules\/[^/]+\/shared\//.test(file)) continue;
    const visit = (node: ts.Node) => {
      if (ts.isMappedTypeNode(node) && node.nameType && ts.isTemplateLiteralTypeNode(node.nameType) && node.type && ts.isTypeLiteralNode(node.type)) {
        const { head, templateSpans } = node.nameType;
        const pattern = new RegExp('^' + escaped(head.text) + templateSpans.map((s) => '[^/ ]+' + escaped(s.literal.text)).join('') + '$');
        out.push({ dir: file.split('/').slice(0, 3).join('/') + '/', pattern, literal: node.type, param: node.typeParameter.name.text });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return out;
}

/** 一个键的每一栏：照表里写的原样（映射出来的键照映射那一段的写法；写法里用到映射变量的按类型写出来） */
function fieldsOf(checker: ts.TypeChecker, key: ts.Symbol, at: ts.Node, template: MappedTemplate | undefined) {
  const entry = checker.getTypeOfSymbolAtLocation(key, at);
  const written = key.declarations
    ?.map((d) => (ts.isPropertySignature(d) && d.type && ts.isTypeLiteralNode(d.type) ? d.type : undefined))
    .find((t) => t !== undefined);
  const literal = written ?? template?.literal;
  const usesParam = (text: string) => !written && !!template && new RegExp('\\b' + template.param + '\\b').test(text);
  const typeOf = (name: string) => {
    const p = entry.getProperty(name);
    return p ? checker.getTypeOfSymbolAtLocation(p, at) : undefined;
  };
  const text = (name: string) => {
    const member = literal?.members.find((m) => m.name && ts.isIdentifier(m.name) && m.name.text === name);
    const own = member && ts.isPropertySignature(member) && member.type ? oneLine(member.type.getText()) : undefined;
    if (own && !usesParam(own)) return own;
    const t = typeOf(name);
    const flags = ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.UseAliasDefinedOutsideCurrentScope;
    return t && oneLine(checker.typeToString(t, at, flags));
  };
  const isFile = (t: ts.Type | undefined) =>
    !!t && checker.getPropertiesOfType(t).some((p) => p.declarations?.some((d) => fileOf(d) === API_TABLE));
  const [query, body, headers, response, events] = FIELDS.map(text);
  const kind: TableEntry['kind'] = typeOf('events')
    ? 'events'
    : isFile(typeOf('response'))
      ? 'file'
      : isFile(typeOf('body'))
        ? 'upload'
        : 'json';
  return { query, body, headers, response: response ?? '', events, kind };
}

/** 一个服务端文件里每处 route<表>(…) 的表展开出来的键 */
function entriesIn(program: ts.Program, file: string, templates: MappedTemplate[]): TableEntry[] {
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(abs(file));
  if (!source) throw new Error('类型程序里没有 ' + file);
  const out: TableEntry[] = [];
  const visit = (node: ts.Node) => {
    const callee = ts.isCallExpression(node) && node.typeArguments?.length === 1 ? declarationOf(checker, node.expression) : undefined;
    if (ts.isCallExpression(node) && node.typeArguments && callee && fileOf(callee) === REGISTRAR) {
      const arg = node.typeArguments[0];
      const declared = ts.isTypeReferenceNode(arg) ? declarationOf(checker, arg.typeName) : undefined;
      if (!declared) throw new Error(file + '：route<' + arg.getText() + '> 的表要写成一个类型名（表在 shared/ 里声明）');
      for (const p of checker.getPropertiesOfType(checker.getTypeFromTypeNode(arg))) {
        const m = KEY.exec(p.name);
        if (!m) throw new Error(file + '：接口表 ' + arg.getText() + ' 的键 ' + p.name + ' 不是“方法 /地址”');
        const declaredIn = fileOf(declared);
        const template = templates.find((t) => declaredIn.startsWith(t.dir) && t.pattern.test(p.name));
        out.push({ key: p.name, method: m[1], path: m[2], table: arg.getText(), declaredIn, ...fieldsOf(checker, p, arg, template) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return out;
}

let cached: TableEntry[] | undefined;
/** 服务端用到的全部接口表的键：同一张表在几处用只算一次，按声明的文件、键排 */
export function serverTableEntries(): TableEntry[] {
  if (cached) return cached;
  const callers = all.filter((f) => isServerPath(f) && /\.ts$/.test(f) && f !== REGISTRAR && readFileSync(f, 'utf8').includes('route<'));
  const host = ts.createCompilerHost(apiCompilerOptions, true);
  // 只看类型，不看 JSDoc
  host.jsDocParsingMode = ts.JSDocParsingMode.ParseForTypeInfo;
  const program = ts.createProgram(callers.map(abs), apiCompilerOptions, host);
  const templates = mappedTemplates(program);
  const seen = new Map<string, TableEntry>();
  for (const e of callers.flatMap((f) => entriesIn(program, f, templates))) seen.set(e.declaredIn + ' ' + e.table + ' ' + e.key, e);
  cached = [...seen.values()].sort((a, b) => a.declaredIn.localeCompare(b.declaredIn) || a.key.localeCompare(b.key));
  return cached;
}
