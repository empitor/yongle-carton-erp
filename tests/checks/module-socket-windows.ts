// 插座值收口的判定（检查在 module-socket-windows.test.ts）。
// 一个模块的服务端（server/、schema/）或前端（web/）里，直接引别家同一个插座值（别的业务模块 server/、schema/、web/
// 出口里小写开头的值；类型是形状，不算；插座文件 sockets/ 只写类型，不算）的文件最多 MAX_DIRECT 个，再多就开窗口登记进
// socketWindows：窗口是唯一引它的文件，交出的值收窄（Pick、写出成员的类型，或解构后重拼），交出的每个成员本模块别处有人用；
// 别的文件从窗口取。登记的例外文件只许点登记的成员（受守的写入口、登记口子）。
// 没登记成窗口的文件不许把别家插座值整个交出去（转出、存成别的名字、放进对象、当参数传），免得开出没登记的窗口。
// 按语法树认本地名，换名引入、解构、下标都认得。登记的窗口和例外会过期：文件没了、不引了、成员不点了都报。
import ts from 'typescript';
import { isLazyEntry } from './module-map.js';
import { refsOf, resolve, scriptKind } from './module-refs.js';

/** 不开窗口时，一个模块（服务端、前端各算）里直接引同一个别家插座值的文件最多几个 */
export const MAX_DIRECT = 2;

export type SocketWindow = {
  /** 使用方模块目录 */
  module: string;
  /** 别家的插座值 */
  socket: string;
  /** 唯一引它的窗口文件（服务端的管 server/、schema/，前端的管 web/） */
  window: string;
  /** 另外许直接引的文件：只许点 members 里的成员（可以写成员链 prompts.register），写明为什么 */
  also?: { file: string; members: string[]; why: string }[];
};

const registryCall = '登记口子要直接调（module-registries 按调用找登记方）';
export const socketWindows: SocketWindow[] = [
  { module: 'modules/finance', socket: 'financeFacts', window: 'modules/finance/server/base/facts-window.ts' },
  {
    module: 'modules/flow', socket: 'operationsForFlow', window: 'modules/flow/server/documents/stock-window.ts',
    also: [{
      file: 'modules/flow/server/operations-hooks.ts', members: ['registerFlow'],
      why: '启动时登记单据事实和连带（memberGuards 只许这里调 registerFlow）',
    }],
  },
  {
    module: 'modules/flow', socket: 'salesForFlow', window: 'modules/flow/server/documents/sales-window.ts',
    also: [{
      file: 'modules/flow/server/rules/order-progress.ts', members: ['setDerivedOrderStatus', 'recomputeOrderTotals'],
      why: '订单状态写回和合计重算只由订单进度直接调（memberGuards）',
    }],
  },
  {
    module: 'modules/flow', socket: 'salesRegistry', window: 'modules/flow/schema/sales-registry-window.ts',
    also: [{ file: 'modules/flow/server/sales-hooks.ts', members: ['registerFlow'], why: registryCall }],
  },
  { module: 'modules/import', socket: 'salesForImport', window: 'modules/import/server/sales-window.ts' },
  {
    module: 'modules/import', socket: 'aiForImport', window: 'modules/import/server/ai-window.ts',
    also: [{ file: 'modules/import/schema/prompt-locations.ts', members: ['prompts.register'], why: registryCall }],
  },
  { module: 'modules/import', socket: 'flowForImport', window: 'modules/import/server/flow-window.ts' },
  { module: 'modules/operations', socket: 'salesForOperations', window: 'modules/operations/server/ledger/sales-window.ts' },
  { module: 'modules/assistant', socket: 'adminForAssistant', window: 'modules/assistant/server/admin-window.ts' },
  {
    module: 'modules/assistant', socket: 'aiForAssistant', window: 'modules/assistant/server/ai-window.ts',
    also: [{ file: 'modules/assistant/schema/prompt-locations.ts', members: ['prompts.register'], why: registryCall }],
  },
  ...['flowForAssistant', 'importForAssistant', 'inboxForAssistant', 'operationsForAssistant', 'overviewForAssistant', 'salesForAssistant']
    .map((socket) => ({ module: 'modules/assistant', socket, window: 'modules/assistant/server/modules-window.ts' })),
  { module: 'modules/finance-facts', socket: 'operationsForFinanceFacts', window: 'modules/finance-facts/server/operations-window.ts' },
  { module: 'modules/finance-facts', socket: 'flowForFinanceFacts', window: 'modules/finance-facts/server/flow-window.ts' },
  { module: 'modules/overview', socket: 'salesForOverview', window: 'modules/overview/server/sales-window.ts' },
  { module: 'modules/overview', socket: 'operationsForOverview', window: 'modules/overview/server/operations-window.ts' },
  { module: 'modules/overview', socket: 'flowForOverview', window: 'modules/overview/server/flow-window.ts' },
  {
    module: 'modules/documents', socket: 'operationsForDocuments', window: 'modules/documents/server/operations-window.ts',
    also: [{
      file: 'modules/documents/server/deletion.ts', members: ['registerBatchExports'],
      why: '启动时登记订货单来源导出（memberGuards 只许这里调 registerBatchExports）',
    }],
  },
  { module: 'modules/documents', socket: 'flowForDocuments', window: 'modules/documents/server/flow-window.ts' },
  { module: 'modules/admin', socket: 'lifecycleForAdmin', window: 'modules/admin/server/lifecycle-window.ts' },
  { module: 'modules/admin', socket: 'flowForAdmin', window: 'modules/admin/server/flow-window.ts' },
  // 前端
  { module: 'modules/overview', socket: 'salesWebForOverview', window: 'modules/overview/web/sales-window.ts' },
  { module: 'modules/overview', socket: 'operationsParts', window: 'modules/overview/web/operations-window.ts' },
  { module: 'modules/overview', socket: 'flowWebForOverview', window: 'modules/overview/web/flow-window.ts' },
  { module: 'modules/assistant', socket: 'documentsWebForAssistant', window: 'modules/assistant/web/documents-window.ts' },
  { module: 'modules/operations', socket: 'salesParts', window: 'modules/operations/web/sales-window.ts' },
  { module: 'modules/admin', socket: 'flowWebForAdmin', window: 'modules/admin/web/flow-window.ts' },
  { module: 'modules/flow', socket: 'salesCatalogReads', window: 'modules/flow/web/sales-window.ts' },
  { module: 'modules/import', socket: 'salesParts', window: 'modules/import/web/sales-window.ts' },
];

export type Source = { file: string; text: string };
/**
 * 一个文件对一个插座值的用法（带行号说明）：点出来的成员链、整个值的用法（转出、存名、放进对象、传参……）、
 * typeof、存进标了收窄类型的常量（只有窗口可以这样交出）
 */
type FileUse = { chains: string[][]; whole: string[]; typeOnly: string[]; narrowed: string[] };

const moduleDir = (f: string) => /^modules\/[^/]+/.exec(f)?.[0];
const sideOf = (f: string) => (/^modules\/[^/]+\/web\//.test(f) ? '前端' : '服务端');
/** 算使用方的文件：模块的 server/、schema/、web/，插座文件除外（插座文件只写类型，要拿别家插座的形状拼自己的） */
export const isUserFile = (f: string) => /^modules\/[^/]+\/(?:server|schema|web)\//.test(f) && !/\/sockets\//.test(f);
/** 别家业务模块的服务端、建表、前端出口（基础是全站标准，不算插座；shared/ 是插座区，不在这条） */
const isOtherSocketSide = (from: string, target: string) => {
  const m = /^(modules\/([^/]+))\/(?:server|schema|web)\//.exec(target);
  return !!m && m[2] !== 'core' && m[1] !== moduleDir(from);
};
const isValueName = (n: string) => /^[a-z]/.test(n);
const lineOf = (sf: ts.SourceFile, n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

/** 名字所在的位置不是引用（属性名、键名、JSX 属性名……） */
function isNameSlot(n: ts.Identifier) {
  const p = n.parent;
  return (ts.isPropertyAccessExpression(p) && p.name === n) || (ts.isPropertyAssignment(p) && p.name === n) ||
    (ts.isBindingElement(p) && p.propertyName === n) || (ts.isQualifiedName(p) && p.right === n) ||
    ts.isJsxAttribute(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) || ts.isPropertyDeclaration(p) ||
    (ts.isExportSpecifier(p) && p.propertyName !== undefined && p.name === n);
}

/** 收窄的形状：Pick、写出成员的类型，或它们的交叉 */
const isNarrowType = (t: ts.TypeNode): boolean =>
  ts.isTypeLiteralNode(t) || (ts.isTypeReferenceNode(t) && t.typeName.getText() === 'Pick') ||
  (ts.isIntersectionTypeNode(t) && t.types.every(isNarrowType));
/** const x: 收窄类型 = 插座值 */
const isNarrowedStore = (n: ts.Identifier) =>
  ts.isVariableDeclaration(n.parent) && n.parent.initializer === n && !!n.parent.type && isNarrowType(n.parent.type);

/** 从引用往外走出的成员链：x.a.b、typeof x.a.b、const { a, b } = x（每个名字一条） */
function chainsOf(n: ts.Identifier): string[][] | undefined {
  const chain: string[] = [];
  let cur: ts.Node = n;
  for (;;) {
    const up: ts.Node = cur.parent;
    if (ts.isPropertyAccessExpression(up) && up.expression === cur) chain.push(up.name.text);
    else if (ts.isQualifiedName(up) && up.left === cur) chain.push(up.right.text);
    else break;
    cur = up;
  }
  if (chain.length) return [chain];
  const p = n.parent;
  if (ts.isVariableDeclaration(p) && p.initializer === n && ts.isObjectBindingPattern(p.name))
    return p.name.elements.map((e) => [(e.propertyName ?? e.name).getText()]);
  return undefined;
}

/** 一个文件里引的别家插座值：本地名（换名也认） → 插座值；export { x } from 别家 记成整个转出 */
function importedSockets(file: string, sf: ts.SourceFile, use: (socket: string) => FileUse) {
  const locals = new Map<string, string>();
  /** 这条 import、export from 指向别家插座那一侧 */
  const fromOther = (spec: ts.Expression | undefined) => {
    const target = spec && ts.isStringLiteral(spec) ? resolve(file, spec.text) : null;
    return !!target && isOtherSocketSide(file, target);
  };
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st) && fromOther(st.moduleSpecifier)) {
      const named = st.importClause?.namedBindings;
      for (const el of named && ts.isNamedImports(named) ? named.elements : []) {
        const name = (el.propertyName ?? el.name).text;
        if (isValueName(name)) { locals.set(el.name.text, name); use(name); }
      }
    }
    if (ts.isExportDeclaration(st) && fromOther(st.moduleSpecifier) && st.exportClause && ts.isNamedExports(st.exportClause))
      for (const el of st.exportClause.elements) {
        const name = (el.propertyName ?? el.name).text;
        if (isValueName(name)) use(name).whole.push(file + ':' + lineOf(sf, el) + ' export { ' + name + ' } from 别家');
      }
  }
  return locals;
}

/** 一个文件对各个别家插座值的用法 */
export function socketUses(file: string, text: string) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file));
  const uses = new Map<string, FileUse>();
  const use = (socket: string): FileUse => {
    const u = uses.get(socket) ?? { chains: [], whole: [], typeOnly: [], narrowed: [] };
    uses.set(socket, u);
    return u;
  };
  const locals = importedSockets(file, sf, use);
  const visit = (n: ts.Node): void => {
    if (ts.isImportDeclaration(n)) return;
    const socket = ts.isIdentifier(n) && !isNameSlot(n) ? locals.get(n.text) : undefined;
    if (socket !== undefined && ts.isIdentifier(n)) {
      const u = use(socket);
      const chains = chainsOf(n);
      const where = file + ':' + lineOf(sf, n);
      if (chains) u.chains.push(...chains);
      else if (ts.isTypeQueryNode(n.parent)) u.typeOnly.push(where + ' typeof ' + n.text);
      else if (isNarrowedStore(n)) u.narrowed.push(where + ' 存成收窄类型的常量');
      else u.whole.push(where + ' 整个用 ' + n.text + '（' + ts.SyntaxKind[n.parent.kind] + '）');
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return uses;
}

type Users = Map<string, Map<string, FileUse>>;
const keyOf = (mod: string, side: string, socket: string) => mod + '|' + side + '|' + socket;

/** 模块 + 前后端 + 插座值 → 直接引它的文件和用法；看不出引了哪些名字的引用记进 out（按需加载的页面入口不算） */
function directUsers(sources: Source[], out: string[]): Users {
  const users: Users = new Map();
  for (const { file, text } of sources.filter((s) => isUserFile(s.file))) {
    const refs = refsOf(file, text).filter((r) => r.target && isOtherSocketSide(file, r.target));
    for (const r of refs.filter((x) => !x.names && !isLazyEntry(x.target ?? '')))
      out.push(file + ':' + r.line + ' 引 ' + r.target + ' 看不出引了哪些名字：改成 import { 名字 } from，插座值经窗口取');
    // 只解析确实按名字引了别家值的文件（省时间）
    if (!refs.some((r) => r.names?.some(isValueName))) continue;
    for (const [socket, u] of socketUses(file, text)) {
      const key = keyOf(moduleDir(file) ?? '', sideOf(file), socket);
      const files = users.get(key) ?? new Map<string, FileUse>();
      users.set(key, files.set(file, u));
    }
  }
  return users;
}

const startsWith = (chain: string[], member: string[]) => member.every((m, i) => chain[i] === m);

/** 例外文件：只许点登记的成员链，登记的成员都还在点 */
function alsoViolations(win: SocketWindow, also: NonNullable<SocketWindow['also']>[number], u: FileUse) {
  const out: string[] = [];
  const members = also.members.map((m) => m.split('.'));
  const how = '（' + also.why + '），别的从窗口 ' + win.window + ' 取';
  for (const c of u.chains.filter((ch) => !members.some((m) => startsWith(ch, m))))
    out.push(also.file + ' 点了 ' + win.socket + '.' + c.join('.') + '：只许点 ' + also.members.join('、') + how);
  for (const w of [...u.whole, ...u.typeOnly, ...u.narrowed]) out.push(w + '：例外文件只许点 ' + win.socket + '.' + also.members.join('、') + how);
  for (const m of also.members.filter((_, i) => !u.chains.some((ch) => startsWith(ch, members[i]))))
    out.push(also.file + ' 已不点 ' + win.socket + '.' + m + '：删掉 socketWindows 里这条例外的这个成员');
  return out;
}

/** 类型里写出的成员名：Pick 的键、类型字面量的属性名（往里走） */
function typeMembers(t: ts.Node, out: string[] = []) {
  if (ts.isLiteralTypeNode(t) && ts.isStringLiteral(t.literal)) out.push(t.literal.text);
  if (ts.isPropertySignature(t) && ts.isIdentifier(t.name)) out.push(t.name.text);
  if (ts.isIndexedAccessTypeNode(t)) return out;
  ts.forEachChild(t, (c) => { typeMembers(c, out); });
  return out;
}

/** 窗口交出的成员名：收窄类型里写的、解构交出的、重拼对象里的 */
function exposedMembers(sf: ts.SourceFile) {
  const names: string[] = [];
  for (const st of sf.statements) {
    if (!ts.isVariableStatement(st) || !st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    for (const d of st.declarationList.declarations) {
      if (ts.isObjectBindingPattern(d.name)) names.push(...d.name.elements.map((e) => e.name.getText()));
      else if (d.type) names.push(...typeMembers(d.type));
      else if (d.initializer && ts.isObjectLiteralExpression(d.initializer))
        names.push(...d.initializer.properties.flatMap((p) => (p.name && ts.isIdentifier(p.name) ? [p.name.text] : [])));
    }
  }
  return names;
}

/** 窗口自己：整个插座值只许在标了收窄类型的声明里交出；交出的成员本模块别处要有人用 */
function windowViolations(win: SocketWindow, u: FileUse, text: string, sources: Source[]) {
  const out: string[] = [];
  const sf = ts.createSourceFile(win.window, text, ts.ScriptTarget.Latest, true, scriptKind(win.window));
  for (const w of u.whole) out.push(w + '：窗口交出的 ' + win.socket + ' 要收窄（标 Pick 或写出成员的类型，或解构后重拼），不原样交出');
  const others = sources.filter((s) => s.file !== win.window && moduleDir(s.file) === win.module && sideOf(s.file) === sideOf(win.window));
  for (const name of new Set(exposedMembers(sf)))
    if (!others.some((s) => new RegExp('\\b' + name + '\\b').test(s.text)))
      out.push(win.window + ' 交出的 ' + name + ' 本模块别处没人用：从窗口里删掉');
  return out;
}

/** 登记了窗口的插座值：窗口以外直接引它的文件、例外文件、窗口自己 */
function registeredViolations(win: SocketWindow, files: Map<string, FileUse>, sources: Source[]) {
  const out: string[] = [];
  for (const [file, u] of files) {
    const also = win.also?.find((a) => a.file === file);
    if (file === win.window) out.push(...windowViolations(win, u, sources.find((s) => s.file === file)?.text ?? '', sources));
    else if (also) out.push(...alsoViolations(win, also, u));
    else out.push(file + ' 直接引 ' + win.socket + '：' + win.module + ' 只经窗口 ' + win.window + ' 用它，从窗口取');
  }
  return out;
}

/** 没登记窗口的插座值：超过 MAX_DIRECT 个文件要开窗口；整个交出去的报 */
function unregisteredViolations(key: string, files: Map<string, FileUse>) {
  const [mod, side, socket] = key.split('|');
  const out = [...files.values()].flatMap((u) => [...u.whole, ...u.narrowed].map((w) =>
    w + '：没登记成窗口的文件不许把别家插座值整个交出去（转出、存成别的名字、放进对象、传参），只点成员；要转给别的文件就开窗口登记'));
  if (files.size > MAX_DIRECT)
    out.push(mod + ' 的' + side + '有 ' + files.size + ' 个文件直接引 ' + socket + '（' + [...files.keys()].join('、') + '）：超过 ' + MAX_DIRECT +
      ' 个就开窗口，只由窗口引它、按用途交出在用的成员，别的文件从窗口取，窗口登记进 tests/checks/module-socket-windows.ts 的 socketWindows');
  return out;
}

/** 登记表过期：窗口、例外文件不在了或不再引这个插座值 */
function staleEntries(windows: readonly SocketWindow[], users: Users, sources: Source[]) {
  const out: string[] = [];
  const has = (f: string) => sources.some((s) => s.file === f);
  for (const w of windows) {
    const files = users.get(keyOf(w.module, sideOf(w.window), w.socket));
    if (moduleDir(w.window) !== w.module) out.push(w.window + ' 要在使用方 ' + w.module + ' 里');
    if (!has(w.window)) out.push('登记的窗口 ' + w.window + ' 不在了：删掉 socketWindows 里这条');
    else if (!files?.has(w.window)) out.push('登记的窗口 ' + w.window + ' 没引 ' + w.socket + '：改正或删掉 socketWindows 里这条');
    for (const a of w.also ?? [])
      if (!has(a.file) || !files?.has(a.file)) out.push('登记的例外 ' + a.file + ' 不在了或已不直接引 ' + w.socket + '：删掉 socketWindows 里这条例外');
  }
  return out;
}

/** 一组文件（路径、内容）里插座值没收口的地方 */
export function socketWindowViolations(sources: Source[], windows: readonly SocketWindow[] = socketWindows) {
  const out: string[] = [];
  const users = directUsers(sources, out);
  for (const [key, files] of users) {
    const [mod, side, socket] = key.split('|');
    const win = windows.find((w) => w.module === mod && w.socket === socket && sideOf(w.window) === side);
    out.push(...(win ? registeredViolations(win, files, sources) : unregisteredViolations(key, files)));
  }
  out.push(...staleEntries(windows, users, sources));
  return [...new Set(out)];
}
