// 共用层放什么的判定（检查在 module-shared-sides.test.ts，规则见 docs/架构/插座.md“共用层放什么”）。
// - shared-one-side：各模块 shared/ 出口（含 modules/core/shared/）的每个名字只有服务端用或只有前端用的报；出口以外的
//   共用层文件里的名字也一样按名字报，没有导出名字、只靠加载时执行的文件只有一端引（算上经共用层别的文件转引的）的一份一条。服务端 = modules/*/server|schema/ 和 server/；
//   前端 = modules/*/web/ 和 src/；测试、脚本不算。插座合同（登记在 socketContracts）不报，登记了却不合条件的报过期。
// - core-shared-owner：基础三个出口（modules/core/{shared,server,web}/index.ts）的名字，基础以外只有一家在用的报（按终态模块
//   算家，装配、基础自己、测试和脚本不算）；合成件（export * as 合成的命名空间、每个成员都是别的声明或函数的对象常量）按成员算，
//   几家在用的合成件里只有一家在用的成员报 X.a。确实是只有一家在用的全站标准登记在 coreStandards 写理由。
// 谁用了哪些名字复用 module-exports.ts 的 exitUses（目标是全部共用层文件：经出口、同模块内部路径都算；export … from 转手不算用，
// 看不出取了什么的按取了全部算），名字顺着转手找到声明（module-sockets-names.ts 的 exported），同一个声明合在一起算。
// 共用层文件 G 用了名字 N：G 被谁用、被谁加载（哪一端、哪一家），N 也算谁的。按文件近似、只会多算不会少算（宁可漏报不误报），
// 反复传到没有新的为止，有循环也停得下。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { exitNames, exitUses, isExit, isWrapper, MAY_COMPUTE, membersRead, primeCheckers } from './module-exports.js';
import { finalModuleOf, ownerModule } from './module-map.js';
import { inModules, isServerPath, isSharedPath, isWebPath } from './module-refs.js';
import { declarations, declaredName, type Decl, type SourceInput } from './module-sockets-names.js';

export type SharedInput = SourceInput & { files: string[] };

/**
 * 只有一家在用、但确实是全站标准（机制、写法、通用组件，只是眼下恰好一家在用）的基础名字：name 是基础三个出口导出的名字，
 * 合成件的成员写 X.a；why 写为什么不归那一家（不许是“搬起来麻烦”）
 */
export const coreStandards: { name: string; why: string }[] = [
  { name: 'isPageHref', why: '页面地址：认站内页面地址是全站页面地址引擎的一部分' },
  { name: 'UserRole', why: '权限：账号角色是全站权限和级别的一部分' },
  { name: 'financePermissions', why: '权限：财务权限名单在全站权限登记里' },
  { name: 'financeOnlyPageAllowed', why: '权限：纯财务账号能开哪些页面，属全站权限规则' },
  { name: 'SseEvent', why: '推送格式：全站流式推送的事件形状' },
  { name: 'SseParser', why: '推送格式：全站流式推送的统一解析' },
  { name: 'serverBusy', why: '报错：服务器忙的全站统一报错' },
  { name: 'APP_VERSION', why: '程序版本号：基础自己的备份、库文件和前端升级提示两端都在用，搬不出基础' },
  { name: 'currencyNames', why: '币种叫法：全站的币种对照，几家页面经基础前端 moneyKit 的 currencyName 用（基础前端不算家，只数得到采购库存）' },
  { name: 'taxRateToBp', why: '税率精度：百分数换成库里的万分比，和几家都用的 percentFromTaxRateBp、readTaxRate 是同一套换算，拆开就有两份' },
  { name: 'pageRegistry.recordLink', why: '页面地址：按记录种类和编号拼记录的站内链接，和 recordHref 同属页面地址引擎' },
  { name: 'textRules.text', why: '文字字段写法：去首尾空白、限长的 zod 写法，基础的 blankText、联系方式字段 contactFields 都由它拼' },
  { name: 'textRules.blankText', why: '文字字段写法：null 当空串的可选文字，基础的联系方式字段 contactFields 也用它' },
  // 基础服务端
  { name: 'ArchiveTarget', why: '归档：归档、恢复只有基础这一份做法（changeArchive），调用方用这个形状描述自己的记录' },
  { name: 'RouteReply', why: '路由写法：route 包的处理函数回什么的形状' },
  { name: 'done', why: '路由写法：写成功只回 { ok: true } 的统一回答，基础自己的升级、清理、出错上报也回它' },
  { name: 'refuse', why: '路由写法：带状态码和原因拒绝的统一回答，基础的页面出错上报也用' },
  { name: 'Throttle', why: '限流：按键计次的限流机制，基础的出错记录（页面上报、请求记录）也用它' },
  { name: 'VersionedSqliteError', why: '配置库：带版本的配置库打不开、版本不对时的错误，基础的配置库机制自己抛' },
  { name: 'VersionedSqliteSpec', why: '配置库：登记带版本的配置库的形状，基础的出错记录库、备份也按它' },
  { name: 'archivedAmongEach', why: '归档标记：记在基础的 record_lifecycle 表，读它只能在基础' },
  { name: 'backupDirectory', why: '备份：备份目录是全站备份机制的一部分，装配的维护命令也用' },
  { name: 'clientNetwork', why: '部署：访客地址按网段认（IPv6 取 /64），和 forwardedClient 同属部署时怎么认访客地址' },
  { name: 'createFullBackup', why: '备份：整库备份，基础的每日自动备份也调它' },
  { name: 'readBackupManifest', why: '备份：读备份的清单，基础的备份、恢复自己也用' },
  { name: 'credentialProtection.Error', why: '凭据加密：凭据保护出错的类型，和加密器、启动核对同属一套凭据保护' },
  { name: 'currentSchemaVersion', why: '业务库升级：业务库结构的版本号由基础的升级记录管' },
  { name: 'deletedRecords.among', why: '永久删除记录：记在基础的 permanent_record_deletions 表，读写只能在基础' },
  { name: 'deletedRecords.has', why: '永久删除记录：记在基础的 permanent_record_deletions 表，读写只能在基础' },
  { name: 'deletedRecords.remember', why: '永久删除记录：记在基础的 permanent_record_deletions 表，读写只能在基础' },
  { name: 'deletionRegistry', why: '登记口子：删除规则由各表主人登记在基础，读登记是口子的另一半（规划、执行在删除归档）' },
  { name: 'forwardedClient', why: '部署：从代理转来的访客地址怎么认，装配的请求关卡也用' },
  { name: 'hasProxyHeaders', why: '部署：请求带没带代理转发头，装配的请求关卡也用' },
  { name: 'proxyIngress', why: '部署：请求是不是从代理入口进来，装配也用' },
  { name: 'localAdministratorActor', why: '权限：本机管理员凭证的签发和核对（isLocalAdministrator）靠同一个文件私有的符号，拆开就能伪造' },
  { name: 'peekSequence', why: '取号：编号计数表 number_sequences 归基础，读写只能在基础' },
  { name: 'takeSequence', why: '取号：编号计数表 number_sequences 归基础，读写只能在基础' },
  { name: 'pipeBytes', why: '推送格式：把字节流原样转给页面，和 openEventStream 同属基础的流式回答' },
  { name: 'problemCategories', why: '出错记录：出错的分类归基础的出错记录' },
  { name: 'programRoot', why: '出错记录：程序目录，基础的出错分类也用它认路径' },
  { name: 'readRecentProblems', why: '出错记录：读基础自己的出错记录库（problems.sqlite）只能在基础' },
  { name: 'registerRecordDeletion', why: '登记口子：某种记录删掉前别的模块要做的事登记在基础' },
  { name: 'resetClear', why: '登记口子：初始化时各模块登记的清空做法，读登记是口子的另一半' },
  { name: 'resetCounts', why: '登记口子：初始化时各模块登记的计数做法，读登记是口子的另一半' },
  { name: 'reviewedAssistantGrant', why: '权限：助手来源写入的批准凭证，发（数据管理）和认（客户产品订单）共用文件私有的登记表，认的一方在下层' },
  { name: 'validAssistantGrant', why: '权限：助手来源写入的批准凭证，发（数据管理）和认（客户产品订单）共用文件私有的登记表，认的一方在下层' },
  { name: 'safeCodeText', why: '遮密钥：给模型和人看的文字统一打码，和 safeText 同一套规则' },
  { name: 'safeText', why: '遮密钥：基础自己的出错记录、出错分类存之前也用它打码' },
  { name: 'storedData.exactlyStorable', why: '库里的数据：存之前核对存进和读回一样，基础的防重复提交、SQL 读写也用' },
  { name: 'storedData.readOrSkip', why: '库里的数据：读不出来的跳过那一条、待记出错记录，和 storedData 别的读法同一套' },
  { name: 'toolKit.CheckedCall', why: '工具写法：工具定义 makers 核对过的调用形状，助手执行工具时用' },
  { name: 'toolKit.PlannedCard', why: '工具写法：工具定义 makers 出方案时的卡片形状' },
  { name: 'toolKit.ReadExtra', why: '工具写法：工具上下文 ToolContext 的一部分' },
  { name: 'toolKit.ToolEmit', why: '工具写法：工具上下文 ToolContext 里推事件的形状' },
  { name: 'toolKit.ToolFile', why: '工具写法：工具上下文 ToolContext 里附件的形状' },
  { name: 'toolKit.WorkflowCard', why: '工具写法：流程类卡片的形状，方案 ToolPlan 和工具定义都用' },
  { name: 'toolKit.IndexEntry', why: '工具写法：记录适配 RecordAdapter 形状的一部分' },
  { name: 'toolKit.Linkable', why: '工具写法：记录适配 RecordAdapter 形状的一部分' },
  { name: 'toolKit.Specific', why: '工具写法：记录适配 RecordAdapter 形状的一部分' },
  { name: 'toolKit.OFFSET_MAX', why: '工具写法：列表工具共用分页 paging 的跳过上限' },
  { name: 'updateRequestResult', why: '防重复提交：请求结果记在基础的 operation_requests 表，读写只能在基础' },
  { name: 'validateOffice', why: '附件校验：Office 文件的校验，基础的附件校验 validateAttachment 自己也用' },
  // 基础前端
  { name: 'BrandLogo', why: '品牌标识：全站的公司标识组件，装配的登录页、导航也用' },
  { name: 'DataRow', why: '通用表格：DataTable 的行形状，基础的记录表格也用' },
  { name: 'SelectAll', why: '通用表格：全选格，基础的记录表格也用' },
  { name: 'SelectRow', why: '通用表格：选中的行的形状，基础的记录列表、选择条也用' },
  { name: 'TableRegion', why: '通用列表：表格区，基础的 DataTable、记录表格也用' },
  { name: 'col', why: '通用表格：DataTable 的列写法，基础的记录单元格也用' },
  { name: 'mon', why: '通用表格：DataTable 金额列的写法（col 的金额版，由 DataTable 按金额显示）' },
  { name: 'FieldKit.Control', why: '通用表单：按字段描述画控件，FieldKit 的格子 Cell 自己也用' },
  { name: 'ListToolbarParts', why: '通用列表工具栏：外框、搜索框、关键下拉的位置，基础的 ListToolbar 自己也由它们拼' },
  { name: 'NoticeTone', why: '页面提示：提示色调的形状，属全站页面提示 notify，装配也用' },
  { name: 'RecordKit.useFreshView', why: '记录列表：业务数据变了重读打开着的记录，基础的记录选择 useRecordSelection 自己也用' },
  { name: 'RecordKit.usePageEdge', why: '记录列表：详情的上一条、下一条走到页边时翻页，基础的记录选择 useRecordSelection 自己也用' },
  { name: 'afterBackLayersClosed', why: '返回键：安卓返回键的弹层登记，基础的升级提示也用' },
  { name: 'hasBackLayer', why: '返回键：安卓返回键的弹层登记，基础的升级提示也用' },
  { name: 'useBackLayer', why: '返回键：安卓返回键的弹层登记，基础的弹层、下拉、详情面板都用' },
  { name: 'canViewFinance', why: '权限：能不能看财务，装配的导航也用' },
  { name: 'imeKey', why: '输入法：选字中的按键不算回车，基础的可搜索下拉也用' },
  { name: 'useIsPhone', why: '手机：按屏宽认手机，基础的选择模式按钮也用' },
  { name: 'pageKit', why: '页面地址：页面登记的读法（标题、分组、页签地址），装配的导航也用' },
  { name: 'pageRefresh', why: '页面刷新：切回页面重取、升级后刷新、没存内容登记，装配也用' },
  { name: 'readEventStream', why: '推送格式：读服务端推送，基础的请求写法 call、升级提示也用' },
  { name: 'readJson', why: '请求写法：读回答正文，基础的请求和登录状态也用' },
  { name: 'request', why: '请求写法：发请求（网络出错换中文、记在途、核对版本），基础的 call 也经它发' },
  { name: 'retryWhenBusy', why: '请求写法：服务器正忙时等一下自动再发一次，和全站的 serverBusy 报错配套，基础的请求写法自己也用' },
  { name: 'serviceUnavailable', why: '请求写法：服务暂时不可用的统一说法，基础的请求写法自己也用' },
];

/**
 * 插座合同：插座的类型要 typeof 一个值（zod 结构、名单常量），值只有一端用、又放不进 server/ 或 web/（插座文件不许引本模块
 * 实现），就留在共用层、不进出口（docs/架构/插座.md“共用层放什么”）。只许被本模块的插座文件和本模块实现引用。
 * file 是共用层文件，why 写插座要它的什么。
 */
export const socketContracts: { file: string; why: string }[] = [
  { file: 'modules/flow/shared/finance-source.ts', why: '插座 flowForFinanceFacts 的 financeContract 要 typeof financeSourceSchemas（财务口径的 zod 结构）' },
  { file: 'modules/admin/shared/record-modules.ts', why: '插座 adminForAssistant 的 recordModules 要 typeof recordModules（记录模块名单）' },
];

/** 基础的三个出口 */
const CORE_EXITS = ['modules/core/shared/index.ts', 'modules/core/server/index.ts', 'modules/core/web/index.ts'];
const isCoreShared = (f: string) => f.startsWith('modules/core/shared/');
const isModuleShared = (f: string) => /^modules\/[^/]+\/shared\//.test(f);
const isModuleSharedExit = (f: string) => isModuleShared(f) && isExit(f);
const moduleDir = (f: string) => f.split('/')[1];

/** 共用层被用的事实：谁用了哪个声明（key 是“文件:位置”）、谁加载了哪个共用层文件 */
type Facts = {
  symbols: { user: string; key: string }[];
  loads: { user: string; file: string }[];
  /** 出口的名字落到哪些声明 */
  keysOf: (exit: string, name: string) => string[];
  /** 出口的名字是合成件时：成员 → 成员的声明（按成员算时才有） */
  membersOf: (exit: string, name: string) => Map<string, string[]> | undefined;
  /** 声明在哪个文件 */
  declaredIn: Map<string, string>;
};

const factsCache = new WeakMap<SharedInput, Facts>();
const declKey = (file: string, node: ts.Node) => file + ':' + node.pos;

/**
 * 同一个文件里用到的顶层声明（G 自己用 N，N 也算 G 被用的那一端）：声明处和 export { } 之外还出现了这个名字就算，
 * 属性名同名也算（只会多算）
 */
function usedInFile(file: string, source: ts.SourceFile) {
  const declared = new Map<string, ts.Node[]>();
  const names = new Set<ts.Node>();
  for (const [name, node] of source.statements.flatMap(declaredName)) {
    declared.set(name, [...(declared.get(name) ?? []), node]);
    const id = ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ||
      ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node) || ts.isModuleDeclaration(node)
      ? node.name
      : undefined;
    if (id) names.add(id);
  }
  const used = new Set<string>();
  const visit = (n: ts.Node) => {
    if (ts.isIdentifier(n) && declared.has(n.text) && !names.has(n) && !ts.isExportSpecifier(n.parent)) used.add(n.text);
    ts.forEachChild(n, visit);
  };
  visit(source);
  return [...used].flatMap((name) => (declared.get(name) ?? []).map((node) => ({ user: file, key: declKey(file, node) })));
}

const isReference = (e: ts.Expression): boolean =>
  isWrapper(e) ? isReference(e.expression) : ts.isIdentifier(e) || ts.isPropertyAccessExpression(e) || ts.isArrowFunction(e) || ts.isFunctionExpression(e);
const memberName = (p: ts.ObjectLiteralElementLike) => {
  const named = ts.isShorthandPropertyAssignment(p) || ts.isMethodDeclaration(p) || (ts.isPropertyAssignment(p) && isReference(p.initializer));
  return named && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) ? p.name.text : undefined;
};

const readCache = new WeakMap<SharedInput, ReturnType<typeof exitUses> & { found: ReturnType<typeof declarations> }>();

/**
 * 两条检查共用一遍取数（最贵的是解析全部模块源码）：各模块共用层文件和基础三个出口被谁用（经出口、同模块内部路径都算），
 * 和顺着出口找声明的办法。引共用层、基础的文件，字面量路径里一定有 shared、core/；算出来的加载另查
 */
function readUses(input: SharedInput) {
  const known = readCache.get(input);
  if (known) return known;
  const targets = input.files.filter((f) => (inModules(f) && isSharedPath(f)) || CORE_EXITS.includes(f));
  const users = input.files.filter((f) => inModules(f) && (isSharedPath(f) || MAY_COMPUTE.test(input.read(f)) || /shared|core\//.test(input.read(f))));
  const read = { ...exitUses({ files: users, read: input.read }, targets, (f, t) => f !== t), found: declarations(input) };
  readCache.set(input, read);
  return read;
}

/**
 * isTarget 的文件（被用的）被 isUser 的文件用的事实。withMembers：合成件按成员算——export * as 合成的命名空间，或每个成员都是
 * 别的声明、函数的对象常量（数据对照表不算）；import { X } 进来的顺着 X.a、X['a']、解构认成员（module-exports.ts 的
 * membersRead），整个传出去、看不出取了什么的算全部成员。命名空间的成员落到声明，对象常量的成员记成“对象的键.成员”
 */
function useFacts(input: SharedInput, isTarget: (f: string) => boolean, isUser: (f: string) => boolean, withMembers: boolean): Facts {
  const all = readUses(input);
  const { exported, source } = all.found;
  const declaredIn = new Map<string, string>();
  const keys = new Map<string, string[]>();
  const keysOf = (target: string, name: string) => {
    const at = target + ' ' + name;
    const found = keys.get(at) ?? exported(target, name).map((d) => {
      const key = declKey(d.file, d.node);
      declaredIn.set(key, d.file);
      return key;
    });
    keys.set(at, found);
    return found;
  };
  const composites = new Map<string, Map<string, string[]> | undefined>();
  const compositeOf = ({ file, node }: Decl): Map<string, string[]> | undefined => {
    if (ts.isNamespaceExport(node)) {
      const spec = node.parent.moduleSpecifier;
      const target = spec && ts.isStringLiteral(spec) && spec.text.startsWith('.') ? input.resolve(file, spec.text) : null;
      return target ? new Map((exitNames([target], input.read).get(target) ?? []).map(([m]) => [m, keysOf(target, m)])) : undefined;
    }
    let init = ts.isVariableDeclaration(node) ? node.initializer : undefined;
    while (init && isWrapper(init)) init = init.expression;
    const names = init && ts.isObjectLiteralExpression(init) ? init.properties.map(memberName) : [];
    if (!names.length || names.some((m) => m === undefined)) return undefined;
    const base = declKey(file, node);
    for (const m of names) declaredIn.set(base + '.' + m, file);
    return new Map(names.map((m) => [m ?? '', [base + '.' + m]]));
  };
  const membersOf = (target: string, name: string) => {
    const at = target + ' ' + name;
    if (!composites.has(at)) {
      const decls = exported(target, name);
      composites.set(at, withMembers && decls.length === 1 ? compositeOf(decls[0]) : undefined);
    }
    return composites.get(at);
  };
  /** file 从 target 按名字引进来的 name 取了哪些成员；找不到 import { name } 的（动态引入等）算全部 */
  const membersTaken = (file: string, target: string, name: string) => {
    const at = source(file);
    const bindings = at.statements.filter(ts.isImportDeclaration).flatMap((n) => {
      const spec = ts.isStringLiteral(n.moduleSpecifier) ? n.moduleSpecifier.text : '';
      const imports = spec.startsWith('.') && input.resolve(file, spec) === target ? n.importClause?.namedBindings : undefined;
      return imports && ts.isNamedImports(imports) ? imports.elements.filter((e) => (e.propertyName ?? e.name).text === name) : [];
    });
    const read = bindings.map((e) => membersRead(e.name, at));
    return !read.length || read.some((r) => r.whole) ? undefined : new Set(read.flatMap((r) => r.members));
  };
  const wanted = (u: { file: string; target: string }) => isUser(u.file) && isTarget(u.target);
  const uses = all.uses.filter(wanted);
  const unclear = all.unclear.filter(wanted);
  // 看不出取了什么的按取了对方全部名字（和合成件的全部成员）算
  const everything = exitNames([...new Set(unclear.map((u) => u.target))], input.read);
  const taken = [
    ...uses.filter((u) => !u.forward).map((u) => ({ ...u, whole: false })),
    ...unclear.flatMap((u) => {
      const names = everything.get(u.target);
      return names ? [{ file: u.file, target: u.target, names: names.map(([n]) => n), whole: true }] : [];
    }),
  ];
  const memberKeys = (u: (typeof taken)[number], name: string) => {
    const members = membersOf(u.target, name);
    if (!members) return [];
    const read = u.whole ? undefined : membersTaken(u.file, u.target, name);
    return [...members].flatMap(([m, at]) => (!read || read.has(m) ? at : []));
  };
  // 要顺着认成员的文件一起装一个类型程序
  primeCheckers([...new Set(taken.filter((u) => !u.whole && u.names.some((n) => membersOf(u.target, n))).map((u) => u.file))].map(source));
  const inFile = input.files.filter((f) => isTarget(f) && isSharedPath(f)).flatMap((f) => usedInFile(f, source(f)));
  for (const { user, key } of inFile) declaredIn.set(key, user);
  const symbols = taken.flatMap((u) =>
    u.names.flatMap((name) => [...keysOf(u.target, name), ...memberKeys(u, name)].map((key) => ({ user: u.file, key }))),
  );
  return { symbols: [...symbols, ...inFile], loads: taken.map((u) => ({ user: u.file, file: u.target })), keysOf, membersOf, declaredIn };
}

function sharedFacts(input: SharedInput): Facts {
  const known = factsCache.get(input);
  if (known) return known;
  const facts = useFacts(input, (f) => inModules(f) && isSharedPath(f), () => true, false);
  factsCache.set(input, facts);
  return facts;
}

/**
 * 每个声明用在哪些地方（哪一端、哪一家），每个共用层文件被哪些地方引。direct(文件)：直接算的；undefined 是要顺着它自己
 * 被谁用来算的共用层文件
 */
function spread(facts: Facts, direct: (file: string) => string[] | undefined) {
  const labels = new Map<string, Set<string>>();
  const loaded = new Map<string, Set<string>>();
  const keysIn = new Map<string, string[]>();
  for (const [key, file] of facts.declaredIn) keysIn.set(file, [...(keysIn.get(file) ?? []), key]);
  const fileLabels = (f: string) => [...(loaded.get(f) ?? []), ...(keysIn.get(f) ?? []).flatMap((k) => [...(labels.get(k) ?? [])])];
  for (let grew = true; grew; ) {
    grew = false;
    const add = (map: Map<string, Set<string>>, key: string, values: string[]) => {
      const set = map.get(key) ?? new Set<string>();
      for (const v of values)
        if (!set.has(v)) {
          set.add(v);
          grew = true;
        }
      map.set(key, set);
    };
    for (const { user, key } of facts.symbols) add(labels, key, direct(user) ?? fileLabels(user));
    for (const { user, file } of facts.loads) add(loaded, file, direct(user) ?? fileLabels(user));
  }
  return {
    ofKeys: (keys: string[]) => new Set(keys.flatMap((k) => [...(labels.get(k) ?? [])])),
    ofFile: (file: string) => new Set(fileLabels(file)),
  };
}

const SERVER = '服务端';
const WEB = '前端';
const sideOf = (f: string) => (isServerPath(f) ? [SERVER] : isWebPath(f) ? [WEB] : isSharedPath(f) ? undefined : []);

/**
 * shared-one-side：各模块 shared/ 出口里只有一端用的名字一个一条；出口以外的共用层文件里不进出口、只有一端用的名字
 * 一个一条；没有导出名字的共用层文件只有一端引的一份一条（插座合同都不算）
 */
export function oneSideViolations(input: SharedInput, contracts = socketContracts): Violation[] {
  const facts = sharedFacts(input);
  const { ofKeys, ofFile } = spread(facts, sideOf);
  const exits = [...exitNames(input.files.filter(isModuleSharedExit), input.read)];
  const names = exits.flatMap(([exit, names]) =>
    names.flatMap(([name, line]) => {
      const sides = ofKeys(facts.keysOf(exit, name));
      return sides.size === 1 ? [{ module: ownerModule(exit).name, file: exit, line, what: '只有' + [...sides][0] + '用 ' + name }] : [];
    }),
  );
  // 出口以外的共用层文件一律按名字查（经出口的名字已在上面查过，同一个声明只报一次）；没有导出名字、只靠加载时执行的按文件查
  const seen = new Set(exits.flatMap(([exit, names]) => names.flatMap(([name]) => facts.keysOf(exit, name))));
  const inner = input.files.filter((f) => isModuleShared(f) && !isExit(f) && !contracts.some((c) => c.file === f));
  const innerExports = exitNames(inner, input.read);
  const innerNames = [...innerExports].flatMap(([file, names]) =>
    names.flatMap(([name, line]) => {
      const keys = facts.keysOf(file, name);
      if (keys.some((k) => seen.has(k))) return [];
      keys.forEach((k) => seen.add(k));
      const sides = ofKeys(keys);
      return sides.size === 1 ? [{ module: ownerModule(file).name, file, line, what: '只有' + [...sides][0] + '用 ' + name + '（不在出口）' }] : [];
    }),
  );
  const files = inner
    .filter((f) => !innerExports.get(f)?.length)
    .flatMap((file) => {
      const sides = ofFile(file);
      return sides.size === 1 ? [{ module: ownerModule(file).name, file, line: 1, what: '只有' + [...sides][0] + '引这份共用层文件' }] : [];
    });
  return [...names, ...innerNames, ...files];
}

/** 登记了却不合插座合同条件的：文件没了、不再只有一端引、本模块插座没引它、别的模块也引它 */
export function staleContracts(input: SharedInput, contracts = socketContracts): string[] {
  const facts = sharedFacts(input);
  const { ofFile } = spread(facts, sideOf);
  return contracts.flatMap(({ file }) => {
    if (!input.files.includes(file)) return [file + '：文件不在了，从 socketContracts 删掉这条登记'];
    const users = facts.loads.filter((l) => l.file === file && !isModuleShared(l.user)).map((l) => l.user);
    const problems = [
      ...(ofFile(file).size === 1 ? [] : ['已经不是只有一端引（该进出口或删掉登记）']),
      ...(users.some((u) => u.includes('/sockets/') && moduleDir(u) === moduleDir(file)) ? [] : ['本模块的插座没在引它']),
      ...[...new Set(users.filter((u) => moduleDir(u) !== moduleDir(file)))].map((u) => u + ' 也在引它（插座合同只给本模块）'),
    ];
    return problems.map((p) => file + '：' + p);
  });
}

/** 算家：基础的共用层顺着它自己被谁用算；基础别处、装配不算 */
const familyOf = (f: string) => {
  if (isCoreShared(f)) return undefined;
  const name = finalModuleOf(f)?.name;
  return name && name !== '基础' && name !== '装配' ? [name] : [];
};

const coreCache = new WeakMap<SharedInput, Facts>();

/** 基础三个出口和基础共用层被基础以外（连同基础共用层自己转用）用的事实，合成件按成员算 */
function coreFacts(input: SharedInput): Facts {
  const known = coreCache.get(input);
  if (known) return known;
  const isTarget = (f: string) => CORE_EXITS.includes(f) || isCoreShared(f);
  const facts = useFacts(input, isTarget, (f) => !f.startsWith('modules/core/') || isCoreShared(f), true);
  coreCache.set(input, facts);
  return facts;
}

/** 一个名字或合成件的一个成员（name 写成 X.a）：基础以外有哪几家在用；whole 是成员所在合成件整个的 */
type CoreName = { exit: string; line: number; name: string; families: string[]; whole?: string[] };

/** 基础三个出口的每个名字，合成件再加每个成员 */
function coreFamilies(input: SharedInput): CoreName[] {
  const facts = coreFacts(input);
  const { ofKeys } = spread(facts, familyOf);
  const familiesOf = (keys: string[]) => [...ofKeys(keys)].sort();
  const exits = CORE_EXITS.filter((e) => input.files.includes(e));
  return [...exitNames(exits, input.read)].flatMap(([exit, names]) =>
    names.flatMap(([name, line]): CoreName[] => {
      const members = [...(facts.membersOf(exit, name) ?? [])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const families = familiesOf([...facts.keysOf(exit, name), ...members.flatMap(([, keys]) => keys)]);
      const each = members.map(([m, keys]) => ({ exit, line, name: name + '.' + m, families: familiesOf(keys), whole: families }));
      return [{ exit, line, name, families }, ...each];
    }),
  );
}

/**
 * core-shared-owner：基础三个出口里基础以外只有一家在用的名字，和几家在用的合成件里只有一家在用的成员（登记在 standards 的
 * 不报），module 记那一家
 */
export function coreOwnerViolations(input: SharedInput, standards = coreStandards): Violation[] {
  return coreFamilies(input)
    .filter(({ name, families, whole }) => families.length === 1 && (whole?.length ?? 2) > 1 && !standards.some((s) => s.name === name))
    .map(({ exit, name, line, families: [owner] }) => ({ module: owner, file: exit, line, what: '基础以外只有 ' + owner + ' 在用 ' + name }));
}

/** 登记了却已不是“只有一家在用”（或出口里没了）的全站标准 */
export function staleStandards(input: SharedInput, standards = coreStandards): string[] {
  const found = new Map(coreFamilies(input).map((n) => [n.name, n.families]));
  return standards
    .filter((s) => found.get(s.name)?.length !== 1)
    .map((s) => s.name + '：' + (found.has(s.name) ? '已经不是只有一家在用' : '基础的出口已经不导出它') + '，从 coreStandards 删掉这条登记');
}
