// 基础不放业务：查 modules/core/{server,shared,schema,web}/ 里的业务表名和业务结构。
// 查哪些按目录定，终态登记给了别的模块、还没搬走的文件照样查，违规一律记在“基础”。取字段在 module-core-clean-fields.ts，
// 收窄（pick/omit 去掉字段）只在证明得了时做，证明在 module-core-clean-proof.ts。
// - 拦什么：字符串、模板文字段、对象键里按整词出现的非基础表名；导出的 type、interface、zod 结构、const、function、class、enum
//   名字按驼峰和下划线拆词后含别的模块名词；导出的 type、interface、zod 对象结构（含经本地别名、嵌套、数组、pick/omit、export default 组成的）里字段名含别的模块名词。
// - 为什么：基础是所有模块都依赖的最底层，放进业务表名或业务结构会让全项目被迫跟着业务一起变。
// - 被拦了先想什么办法：把业务结构搬回所属模块，把写死的表名或映射改成由业务模块往基础登记；确认不是业务含义的误报，
//   再登记进本文件的 notBusiness 并写明原因。
// - 例外登记在哪：本文件的 notBusiness（过期就让检查失败）；core-clean 和 core-web-clean 分别记录原有范围和前端范围的基线。
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { followupBaseline, type Violation } from './module-baseline.js';
import { fieldExtractor, type FieldRef } from './module-core-clean-fields.js';
import { unwrapValue } from './module-core-clean-proof.js';
import { tableOwner, tableOwners, tablePrefixOwners } from './module-map.js';
import { files, isCode, scriptKind } from './module-refs.js';

const CORE_WEB = 'modules/core/web';
export const CORE_DIRS = ['modules/core/server', 'modules/core/shared', 'modules/core/schema', CORE_WEB] as const;
/** 这几个目录所在的模块：违规记在它名下，不按文件的终态模块记 */
const CORE_MODULE = '基础';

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
    file: 'modules/core/server/http/assistant-approval.ts',
    kind: '结构',
    name: 'reviewedAssistantGrant',
    why: '确认卡片的凭据由基础签发，助手（modules/assistant/server/tools/records-save.ts）和数据管理（modules/admin/server/managed-save.ts）调它签发；业务模块不能往上用助手，只能放在基础',
  },
  {
    file: 'modules/core/server/http/assistant-approval.ts',
    kind: '结构',
    name: 'validAssistantGrant',
    why: '业务服务（如 modules/sales/server/save-record.ts）用它验凭据；业务模块不能往上用助手，只能放在基础',
  },
  {
    file: 'modules/core/server/http/permissions.ts',
    kind: '结构',
    name: 'requireSuperAdminAccount',
    why: '基础的权限规则（各模块都要用），名字里的 Account 只是和“超级模式”区分，不是账号模块的东西',
  },
  {
    file: 'modules/core/server/records/deletion-rules.ts',
    kind: '结构',
    name: 'DeletionContext',
    field: 'mark',
    why: '删除上下文里的请求标记对象，不是产品唛头',
  },
  {
    file: 'modules/core/server/records/deletion-rules.ts',
    kind: '结构',
    name: 'DeletionPlanner',
    field: 'order',
    why: '删除规划器的执行先后顺序，不是业务订单',
  },
  ...['ProblemEntry', 'ProblemFilter'].map((name) => ({
    file: 'modules/core/server/diagnostics/problem-log.ts',
    kind: '结构' as const,
    name,
    field: 'account',
    why: '出错记录（归基础）里记的操作人名字，只是一段文字，不是账号模块的结构',
  })),
  {
    file: 'modules/core/server/http/request-auth.ts',
    kind: '结构',
    name: 'RequestAuth',
    field: 'verifyPassword',
    why: '请求身份接口由基础定义、装配把账号的实现传进来（低层定义接口、高层登记）',
  },
  {
    file: 'modules/core/server/http/request-auth.ts',
    kind: '结构',
    name: 'splitPassword',
    why: '用户定：留在基础。只把正文里的本人密码拆出来交给 RequestAuth.verifyPassword，删除归档、数据管理在用；验密码的实现仍由账号经装配传进来',
  },
  // 用户定留在基础的两份账号文件：逐个名字登记，不整份放过，新加的名字和结构里的业务字段照样查
  ...[
    // 账号申请的种类（accountRequestKinds、AccountRequestKind）不是权限和级别，不放行：第 1 批跟账号走
    'FinancePermission', 'financePermissions', 'accountLevels', 'AccountLevel', 'accountLevelNames',
  ].map((name) => ({
    file: 'modules/core/shared/accounts.ts',
    kind: '结构' as const,
    name,
    why: '用户定：留在基础。accounts.ts 是权限和级别的叫法，基础判权限要用',
  })),
  ...[
    'financeOnlyAccount', 'financeOnlyApiAllowed', 'financeOnlyToolAllowed', 'financeOnlyPageAllowed',
    'financeViewer', 'superAdminAccount',
  ].map((name) => ({
    file: 'modules/core/shared/account-scope.ts',
    kind: '结构' as const,
    name,
    why: '用户定：留在基础。account-scope.ts 按权限和级别判断账号的范围（财务专用账号、能不能进财务页、是不是超级管理员），各模块都在用',
  })),
];

/** 同名通用界面部件。只登记单个名字或无数据载荷的事件。 */
notBusiness.push(
  {
    file: 'modules/core/web/auth-state.ts',
    kind: '结构',
    name: 'canViewFinance',
    why: '会话的权限判断直接复用基础的 financeViewer，不含财务单据或会计口径',
  },
  ...['erp-open-assistant', 'erp-assistant-launcher-change'].map((field) => ({
    file: 'modules/core/web/events.ts',
    kind: '结构' as const,
    name: 'AppEvents',
    field,
    why: '跨页面的打开或位置变更通知，无业务数据载荷',
  })),
  ...['PasswordField', 'LabeledPasswordField'].map((name) => ({
    file: 'modules/core/web/PasswordField.tsx',
    kind: '结构' as const,
    name,
    why: '复用浏览器的密码输入控件与显隐按钮，密码规则由调用方或装配传入',
  })),
  {
    file: 'modules/core/web/index.ts',
    kind: '结构',
    name: 'PasswordField',
    why: '基础的浏览器输入控件别名，供账号、删除和初始化的确认窗口复用',
  },
  {
    file: 'modules/core/web/required-guide.ts',
    kind: '结构',
    name: 'markMissing',
    why: 'mark 指给未填的通用表单控件标红和聚焦',
  },
  {
    file: 'modules/core/web/slots.tsx',
    kind: '结构',
    name: 'registerAccountSessionReader',
    why: '基础请求入口需读取会话凭证。读取和解析由账号模块提供并经装配传入',
  },
);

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
  return owner && owner !== CORE_MODULE ? owner : undefined;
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

// ---- 单文件与全项目扫描 ----

type ExportEntry = { name: string; localName?: string; expr?: ts.Expression; pos: number };
type ScanCtx = { file: string; source: ts.SourceFile; ignored: readonly NotBusiness[]; used: Set<NotBusiness> };

const boundIds = (name: ts.BindingName): ts.Identifier[] =>
  ts.isIdentifier(name) ? [name] : name.elements.flatMap((e) => (ts.isBindingElement(e) ? boundIds(e.name) : []));
const hasExport = (n: ts.Statement) =>
  ts.canHaveModifiers(n) && !!ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** 本文件声明并导出的名字（含本地 export { a }、改名重导出、export default 表达式）；原样转发的重导出由源头定义文件报 */
function exportedEntries(n: ts.Statement, source: ts.SourceFile): ExportEntry[] {
  if (ts.isExportAssignment(n) && !n.isExportEquals) {
    const unwrapped = unwrapValue(n.expression);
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
    return n.exportClause.elements.map((e) => {
      const local = e.propertyName ?? e.name;
      // export { x as default } 和 export default x 是一回事，字段按同样的办法取
      const expr = e.name.text === 'default' && ts.isIdentifier(local) ? local : undefined;
      return { name: e.name.text, localName: local.text, expr, pos: e.name.getStart(source) };
    });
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
      else out.push({ module: CORE_MODULE, file: c.file, line: lineAt(c.source, baseOffset + (m.index ?? 0)), what: '表名 ' + lower + '（' + owner + '）' });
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
    const owner = ownerByNoun(ref.field);
    if (!owner) continue;
    const skip = c.ignored.find(
      (i) => i.file === c.file && i.kind === '结构' && i.field === ref.field && (i.name === exportName || i.name === ref.decl),
    );
    if (skip) c.used.add(skip);
    else if (!firstOwner) firstOwner = owner;
  }
  return firstOwner;
}

function structureHitsInSource(c: ScanCtx): Violation[] {
  const { fromNamed, fromExpr } = fieldExtractor(c.source);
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
      if (owner) out.push({ module: CORE_MODULE, file: c.file, line: lineAt(c.source, entry.pos), what: '结构 ' + entry.name + '（' + owner + '）' });
    }
  }
  return out;
}

const byPlace = (a: Violation, b: Violation) => a.file.localeCompare(b.file) || a.line - b.line || a.what.localeCompare(b.what);

function analyzeFile(file: string, text: string, ignored: readonly NotBusiness[]) {
  const ctx: ScanCtx = {
    file,
    source: ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, scriptKind(file)),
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

/** 要检查的全部基础源码文件（modules/core/server/、modules/core/shared/、modules/core/schema/）；哪个目录没源码就报错，不静默扫 0 个 */
export const coreFiles = () => CORE_DIRS.flatMap(coreDirFiles).sort();
function coreDirFiles(dir: string) {
  const found = files(dir).filter(isCode);
  if (!found.length) throw new Error(dir + ' 下没有源码：基础搬了家先改 CORE_DIRS，不许静默扫 0 个文件');
  return found;
}

/** 扫描全项目的基础源码 */
export const projectCoreClean = (ignored: readonly NotBusiness[] = notBusiness) =>
  scanCoreClean(coreFiles().map((file) => ({ file, text: readFileSync(file, 'utf8') })), ignored);

/** 全项目的违规清单（基线比对和 modules:baseline 脚本用） */
export function coreCleanBaselines(violations: Violation[]) {
  const isCoreWeb = ({ file }: Violation) => file.startsWith(CORE_WEB + '/');
  return [
    { check: 'core-clean', entries: violations.filter((item) => !isCoreWeb(item)) },
    { check: followupBaseline.coreWeb, entries: violations.filter(isCoreWeb) },
  ];
}
