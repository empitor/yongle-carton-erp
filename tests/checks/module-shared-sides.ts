// 共用层放什么的判定（检查在 module-shared-sides.test.ts，规则见 docs/架构/插座.md“共用层放什么”）。
// - shared-one-side：各模块 shared/ 出口（含 modules/core/shared/）的每个名字只有服务端用或只有前端用的报；出口以外的
//   共用层文件里的名字也一样按名字报，没有导出名字、只靠加载时执行的文件只有一端引（算上经共用层别的文件转引的）的一份一条。服务端 = modules/*/server|schema/ 和 server/；
//   前端 = modules/*/web/ 和 src/；测试、脚本不算。插座合同（登记在 socketContracts）不报，登记了却不合条件的报过期。
// - core-shared-owner：基础三个出口（modules/core/{shared,server,web}/index.ts）的名字，基础以外只有一家在用的报（按终态模块
//   算家，装配、基础自己、测试和脚本不算）；合成件（export * as 合成的命名空间、每个成员都是别的声明或函数的对象常量）一律按成员算，
//   只有一家在用的成员报 X.a。确实是只有一家在用的全站标准登记在 coreStandards 写理由（合成件只能按成员登记，往里新加的成员照样查）。
//   业务模块里基础名字的写法认得的才算用量，认不出的报（转出、换名再转出、存进别的东西再转出、合成件整个拿来用、下标取等，
//   放行名单见 module-core-forms.ts）：写法认不出就看不出谁真在用。
// 谁用了哪些名字复用 module-exports.ts 的 exitUses（目标是全部共用层文件：经出口、同模块内部路径都算；export … from 转手不算用，
// 看不出取了什么的按取了全部算，基础的名字只算认得的），名字顺着转手找到声明（module-sockets-names.ts 的 exported），同一个声明合在一起算。
// 共用层文件 G 用了名字 N：G 被谁用、被谁加载（哪一端、哪一家），N 也算谁的。按文件近似、只会多算不会少算（宁可漏报不误报），
// 反复传到没有新的为止，有循环也停得下。
import ts from 'typescript';
import type { Violation } from './module-baseline.js';
import { coreForms, isConstantDecl } from './module-core-forms.js';
import { exitNames, exitUses, isExit, isWrapper, MAY_COMPUTE } from './module-exports.js';
import { finalModuleOf, ownerModule } from './module-map.js';
import { inModules, isServerPath, isSharedPath, isWebPath } from './module-refs.js';
import { declarations, declaredName, type Decl, type SourceInput } from './module-sockets-names.js';

export type SharedInput = SourceInput & { files: string[] };

/**
 * 只有一家在用、但确实是全站标准（机制、写法、通用组件，只是眼下恰好一家在用）的基础名字：name 是基础三个出口导出的名字，
 * 合成件只能逐个成员登记、写 X.a（整个登记报过期）；why 写为什么不归那一家（不许是“搬起来麻烦”）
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
  { name: 'taxRateToBp', why: '税率精度：百分数换成库里的万分比，和几家都用的 percentFromTaxRateBp、readTaxRate 是同一套换算，拆开就有两份' },
  { name: 'pageRegistry.recordLink', why: '页面地址：按记录种类和编号拼记录的站内链接，和 recordHref 同属页面地址引擎' },
  { name: 'textRules.text', why: '文字字段写法：去首尾空白、限长的 zod 写法，基础的 blankText、联系方式字段 contactFields 都由它拼' },
  { name: 'textRules.blankText', why: '文字字段写法：null 当空串的可选文字，基础的联系方式字段 contactFields 也用它' },
  { name: 'currencyNames', why: '金额：币种的叫法，和认币种写法的 inspectCurrency 同一份 currency.ts；助手、识别导入的页面经基础前端 moneyKit.currencyName 用，基础前端不算家' },
  // 基础服务端
  { name: 'ArchiveTarget', why: '归档：归档、恢复只有基础这一份做法（changeArchive），调用方用这个形状描述自己的记录' },
  { name: 'RouteReply', why: '路由写法：route 包的处理函数回什么的形状' },
  { name: 'done', why: '路由写法：写成功只回 { ok: true } 的统一回答，和 route、refuse 同属 route 包，基础的页面出错上报（page-problems.ts）也回它' },
  { name: 'refuse', why: '路由写法：带状态码和原因拒绝的统一回答，基础的页面出错上报也用' },
  { name: 'Throttle', why: '限流：按键计次的限流机制，基础的出错记录（页面上报、请求记录）也用它' },
  { name: 'VersionedSqliteError', why: '配置库：带版本的配置库打不开、版本不对时的错误，基础的配置库机制自己抛' },
  { name: 'VersionedSqliteSpec', why: '配置库：登记带版本的配置库的形状，基础的出错记录库、备份也按它' },
  { name: 'archivedAmongEach', why: '归档标记：记在基础的 record_lifecycle 表，读它只能在基础' },
  { name: 'backupDirectory', why: '部署配置：备份目录取环境变量 ERP_BACKUP_DIR，和配置目录 configDirectory（同在 config-paths.ts）、业务库路径 defaultDbPath 是同一套部署路径，不归哪一家' },
  { name: 'createFullBackup', why: '备份：整库备份，基础的每日自动备份也调它' },
  { name: 'readBackupManifest', why: '备份：读备份的清单，基础的备份、恢复自己也用' },
  { name: 'credentialProtection.Error', why: '凭据加密：凭据保护出错的类型，和加密器、启动核对同属一套凭据保护' },
  { name: 'currentSchemaVersion', why: '业务库升级：业务库结构的版本号由基础的升级记录管' },
  { name: 'deletedRecords.among', why: '永久删除记录：记在基础的 permanent_record_deletions 表，读写只能在基础' },
  { name: 'deletedRecords.has', why: '永久删除记录：记在基础的 permanent_record_deletions 表，读写只能在基础' },
  { name: 'deletedRecords.remember', why: '永久删除记录：记在基础的 permanent_record_deletions 表，读写只能在基础' },
  { name: 'deletionRegistry.all', why: '登记口子：读文件私有的删除规则登记 allRules，只能和各表主人用的 registerTableDeletion 写在同一个文件' },
  { name: 'deletionRegistry.recordHooks', why: '登记口子：读文件私有的 recordHooks，只能和别的模块用的 registerRecordDeletion 写在同一个文件' },
  { name: 'deletionRegistry.table', why: '登记口子：读文件私有的删除规则登记 tableRules，只能和各表主人用的 registerTableDeletion 写在同一个文件' },
  { name: 'forwardedClient', why: '部署配置：代理转来的访客地址（x-erp-client-ip）怎么认，和 readDeployment、proxyIngress、hasProxyHeaders 同一份 deployment.ts，不归哪一家' },
  { name: 'hasProxyHeaders', why: '部署配置：请求带没带代理转发头，和 readDeployment、forwardedClient、proxyIngress 同一份 deployment.ts，不归哪一家' },
  { name: 'proxyIngress', why: '部署配置：请求是不是从代理入口进来，比的就是 readDeployment 读出的 Deployment 里的代理端口，不归哪一家' },
  { name: 'localAdministratorActor', why: '权限：本机管理员凭证的签发和核对（isLocalAdministrator）靠同一个文件私有的符号，拆开就能伪造' },
  { name: 'peekSequence', why: '取号：编号计数表 number_sequences 归基础，读写只能在基础' },
  { name: 'takeSequence', why: '取号：编号计数表 number_sequences 归基础，读写只能在基础' },
  { name: 'problemCategories', why: '出错记录：出错的分类归基础的出错记录' },
  { name: 'programRoot', why: '出错记录：程序目录，基础的出错分类也用它认路径' },
  { name: 'readRecentProblems', why: '出错记录：读基础自己的出错记录库（problems.sqlite）只能在基础' },
  { name: 'registerRecordDeletion', why: '登记口子：基础的机制，某种记录删掉前别的模块要做的事登记在这里（眼下只有识别导入登记），删除归档的删除引擎经 deletionRegistry.recordHooks 读' },
  { name: 'reviewedAssistantGrant', why: '权限：助手来源写入的批准凭据，发证（数据管理）和验证（客户产品订单）共用文件私有的凭据表 grants、拆不开；两方分在两家，放进任一家都要把签发口露给别人' },
  { name: 'validAssistantGrant', why: '权限：助手来源写入的批准凭据，发证（数据管理）和验证（客户产品订单）共用文件私有的凭据表 grants、拆不开；两方分在两家，放进任一家都要把签发口露给别人' },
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
  { name: 'BrandLogo', why: '品牌标识：全站同一个公司标识，装配的登录页、导航和单据导出的单据预览都画它，不是哪一家的东西' },
  { name: 'DataRow', why: '通用表格：DataTable 的行形状，基础的记录表格也用' },
  { name: 'SelectAll', why: '通用表格：全选格，基础的记录表格也用' },
  { name: 'SelectRow', why: '通用表格：选中的行的形状，基础的记录列表、选择条也用' },
  { name: 'TableRegion', why: '通用列表：表格区，基础的 DataTable、记录表格也用' },
  { name: 'FieldKit.Control', why: '通用表单：按字段描述画控件，FieldKit 的格子 Cell 自己也用' },
  { name: 'ListToolbarParts.ListSearch', why: '通用列表工具栏：搜索框，基础的 ListToolbar 自己也由它拼' },
  { name: 'ListToolbarParts.ListToolbarFrame', why: '通用列表工具栏：外框，基础的 ListToolbar 自己也由它拼' },
  { name: 'ListToolbarParts.ListToolbarKey', why: '通用列表工具栏：关键下拉的位置，基础的 ListToolbar 自己也由它拼' },
  { name: 'NoticeTone', why: '页面提示：提示色调的形状，属全站页面提示 notify，装配也用' },
  { name: 'RecordKit.useFreshView', why: '记录列表：业务数据变了重读打开着的记录，基础的记录选择 useRecordSelection 自己也用' },
  { name: 'RecordKit.usePageEdge', why: '记录列表：详情的上一条、下一条走到页边时翻页，基础的记录选择 useRecordSelection 自己也用' },
  { name: 'afterBackLayersClosed', why: '返回键：安卓返回键的弹层登记，基础的升级提示也用' },
  { name: 'hasBackLayer', why: '返回键：安卓返回键的弹层登记，基础的升级提示也用' },
  { name: 'useBackLayer', why: '返回键：安卓返回键的弹层登记，基础的弹层、下拉、详情面板都用' },
  { name: 'imeKey', why: '输入法：选字中的按键不算回车，基础的可搜索下拉也用' },
  { name: 'useIsPhone', why: '手机：按屏宽认手机，基础的选择模式按钮也用' },
  { name: 'pageKit.PageTab', why: '页面登记的读法：页面能切哪些页签，类型只从基础页面引擎（shared/pages.ts）的 pageParams 推，哪一家的页面都一样' },
  { name: 'pageKit.TabbedPageId', why: '页面登记的读法：登记了页签参数的页面，类型只从基础页面引擎的 pageParams 推，哪一家的页面都一样' },
  { name: 'pageKit.pageTitle', why: '页面登记的读法：页面标题，只读基础页面引擎的 pages，哪一家的页面都一样取（装配的导航、顶栏也用）' },
  { name: 'pageKit.pagesInGroup', why: '页面登记的读法：按分组列页面，只读基础页面引擎的 pages（装配的导航也用）' },
  { name: 'pageKit.withPageTab', why: '页面地址：切页签的站内地址，只经基础页面引擎的 pageParams、pageHref 拼，哪一家的页面都一样' },
  { name: 'pageRefresh.useUnsavedContent', why: '页面刷新：登记有没存的内容，登记表 unsavedHolders 是文件私有的，由基础的 reloadAfterUpgrade 读（登记着就不自动刷新）' },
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
  /** 按成员算时认不出的写法 */
  problems: Violation[];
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
  const found = declarations(input);
  const read = { ...exitUses({ files: users, read: input.read, source: found.source }, targets, (f, t) => f !== t), found };
  readCache.set(input, read);
  return read;
}

/** 目标文件（各模块共用层、基础三个出口）各导出的名字、在哪一行：readUses 解析时顺带取了，不再解析一遍 */
const namesOf = (input: SharedInput, files: string[]) => new Map(files.map((f) => [f, readUses(input).names.get(f) ?? []] as const));

/**
 * 按成员算时怎么认：taken 是 file 从 target 引的合成件 name 认得的成员（undefined 算全部成员）；counts 为假的那一行引用不算用量；
 * problems 是认不出的写法（module-core-forms.ts）
 */
type MemberRead = {
  taken: (file: string, target: string, name: string) => Set<string> | undefined;
  counts: (file: string, line: number) => boolean;
  problems: Violation[];
};

/**
 * isTarget 的文件（被用的）被 isUser 的文件用的事实。给了 reader 的合成件按成员算——export * as 合成的命名空间，或每个成员都是
 * 别的声明、函数的对象常量（数据对照表不算），成员按 reader 认（reader 拿到认合成件的办法）。命名空间的成员落到声明，
 * 对象常量的成员记成“对象的键.成员”
 */
function useFacts(
  input: SharedInput,
  isTarget: (f: string) => boolean,
  isUser: (f: string) => boolean,
  reader?: (isComposite: (target: string, name: string) => boolean) => MemberRead,
): Facts {
  const all = readUses(input);
  const { exported, source } = all.found;
  const declaredIn = new Map<string, string>();
  const decls = new Map<string, Decl[]>();
  const declsOf = (target: string, name: string) => {
    const at = target + ' ' + name;
    const found = decls.get(at) ?? exported(target, name);
    decls.set(at, found);
    return found;
  };
  const keysOf = (target: string, name: string) =>
    declsOf(target, name).map((d) => {
      const key = declKey(d.file, d.node);
      declaredIn.set(key, d.file);
      return key;
    });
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
    if (!reader) return undefined;
    const at = target + ' ' + name;
    if (!composites.has(at)) {
      const found = declsOf(target, name);
      composites.set(at, found.length === 1 ? compositeOf(found[0]) : undefined);
    }
    return composites.get(at);
  };
  const read = reader?.((target, name) => membersOf(target, name) !== undefined);
  const wanted = (u: { file: string; target: string; line: number }) => isUser(u.file) && isTarget(u.target) && (read?.counts(u.file, u.line) ?? true);
  const uses = all.uses.filter(wanted);
  const unclear = all.unclear.filter(wanted);
  // 看不出取了什么的按取了对方全部名字（和合成件的全部成员）算
  const everything = namesOf(input, [...new Set(unclear.map((u) => u.target))]);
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
    const got = u.whole ? undefined : read?.taken(u.file, u.target, name);
    return [...members].flatMap(([m, at]) => (!got || got.has(m) ? at : []));
  };
  const inFile = input.files.filter((f) => isTarget(f) && isSharedPath(f)).flatMap((f) => usedInFile(f, source(f)));
  for (const { user, key } of inFile) declaredIn.set(key, user);
  const symbols = taken.flatMap((u) =>
    u.names.flatMap((name) => [...keysOf(u.target, name), ...memberKeys(u, name)].map((key) => ({ user: u.file, key }))),
  );
  const loads = taken.map((u) => ({ user: u.file, file: u.target }));
  return { symbols: [...symbols, ...inFile], loads, keysOf, membersOf, declaredIn, problems: read?.problems ?? [] };
}

function sharedFacts(input: SharedInput): Facts {
  const known = factsCache.get(input);
  if (known) return known;
  const facts = useFacts(input, (f) => inModules(f) && isSharedPath(f), () => true);
  factsCache.set(input, facts);
  return facts;
}

type Spread = { ofKeys: (keys: string[]) => Set<string>; ofFile: (file: string) => Set<string> };
/** 同一份事实、同一种算法只传一遍（报名字和查登记过期都要） */
const spreadCache = new WeakMap<Facts, Map<(file: string) => string[] | undefined, Spread>>();

/**
 * 每个声明用在哪些地方（哪一端、哪一家），每个共用层文件被哪些地方引。direct(文件)：直接算的；undefined 是要顺着它自己
 * 被谁用来算的共用层文件
 */
function spread(facts: Facts, direct: (file: string) => string[] | undefined): Spread {
  const known = spreadCache.get(facts)?.get(direct);
  if (known) return known;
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
  const result = {
    ofKeys: (keys: string[]) => new Set(keys.flatMap((k) => [...(labels.get(k) ?? [])])),
    ofFile: (file: string) => new Set(fileLabels(file)),
  };
  spreadCache.set(facts, (spreadCache.get(facts) ?? new Map<(file: string) => string[] | undefined, Spread>()).set(direct, result));
  return result;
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
  const exits = [...namesOf(input, input.files.filter(isModuleSharedExit))];
  const names = exits.flatMap(([exit, names]) =>
    names.flatMap(([name, line]) => {
      const sides = ofKeys(facts.keysOf(exit, name));
      return sides.size === 1 ? [{ module: ownerModule(exit).name, file: exit, line, what: '只有' + [...sides][0] + '用 ' + name }] : [];
    }),
  );
  // 出口以外的共用层文件一律按名字查（经出口的名字已在上面查过，同一个声明只报一次）；没有导出名字、只靠加载时执行的按文件查
  const seen = new Set(exits.flatMap(([exit, names]) => names.flatMap(([name]) => facts.keysOf(exit, name))));
  const inner = input.files.filter((f) => isModuleShared(f) && !isExit(f) && !contracts.some((c) => c.file === f));
  const innerExports = namesOf(input, inner);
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
const isCoreTarget = (f: string) => CORE_EXITS.includes(f) || isCoreShared(f);

/**
 * 基础三个出口和基础共用层被基础以外（连同基础共用层自己转用）用的事实，合成件按成员算。业务模块的文件只有认得的写法算用量
 * （module-core-forms.ts：认得的 import { } 那几行、认得的成员），认不出的记进 problems；装配、测试不算家，成员照全部算
 */
function coreFacts(input: SharedInput): Facts {
  const known = coreCache.get(input);
  if (known) return known;
  const { uses, unclear, found } = readUses(input);
  const files = [...new Set([...uses, ...unclear].filter((u) => isCoreTarget(u.target) && familyOf(u.file)?.length).map((u) => u.file))];
  const kinds = new Map<string, { constant: boolean; type: boolean }>();
  const kindOf = (target: string, name: string) => {
    const at = target + ' ' + name;
    const decls = kinds.has(at) ? [] : found.exported(target, name);
    const kind = kinds.get(at) ?? {
      constant: decls.some((d) => isConstantDecl(d.node)),
      type: decls.length > 0 && decls.every((d) => ts.isInterfaceDeclaration(d.node) || ts.isTypeAliasDeclaration(d.node)),
    };
    kinds.set(at, kind);
    return kind;
  };
  const isConstant = (target: string, name: string) => kindOf(target, name).constant;
  const isType = (target: string, name: string) => kindOf(target, name).type;
  const facts = useFacts(input, isCoreTarget, (f) => !f.startsWith('modules/core/') || isCoreShared(f), (isComposite) => {
    const rules = { isCore: isCoreTarget, isComposite, isConstant, isType, owner: (f: string) => familyOf(f)?.[0] ?? '' };
    const forms = coreForms(input, files, rules);
    return { taken: forms.members, counts: (f, line) => !forms.covers(f) || forms.plainAt(f, line), problems: forms.problems };
  });
  coreCache.set(input, facts);
  return facts;
}

/** 一个名字或合成件的一个成员（name 写成 X.a）：基础以外有哪几家在用；composite：是合成件（只按成员报、按成员登记） */
type CoreName = { exit: string; line: number; name: string; families: string[]; composite?: boolean };

/** 基础三个出口的每个名字，合成件再加每个成员 */
function coreFamilies(input: SharedInput): CoreName[] {
  const facts = coreFacts(input);
  const { ofKeys } = spread(facts, familyOf);
  const familiesOf = (keys: string[]) => [...ofKeys(keys)].sort();
  const exits = CORE_EXITS.filter((e) => input.files.includes(e));
  return [...namesOf(input, exits)].flatMap(([exit, names]) =>
    names.flatMap(([name, line]): CoreName[] => {
      const found = facts.membersOf(exit, name);
      const members = [...(found ?? [])].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
      const each = members.map(([m, keys]) => ({ exit, line, name: name + '.' + m, families: familiesOf(keys) }));
      return [{ exit, line, name, families: familiesOf(facts.keysOf(exit, name)), composite: found !== undefined }, ...each];
    }),
  );
}

/**
 * core-shared-owner：基础三个出口里基础以外只有一家在用的名字、合成件成员（登记在 standards 的不报），module 记那一家；
 * 业务模块里认不出的基础名字写法（含转出基础的名字），module 记写的那一家
 */
export function coreOwnerViolations(input: SharedInput, standards = coreStandards): Violation[] {
  const names = coreFamilies(input)
    .filter(({ name, families, composite }) => families.length === 1 && !composite && !standards.some((s) => s.name === name))
    .map(({ exit, name, line, families: [owner] }) => ({ module: owner, file: exit, line, what: '基础以外只有 ' + owner + ' 在用 ' + name }));
  return [...names, ...coreFacts(input).problems];
}

/** 登记了却已不是“只有一家在用”（或出口里没了）的全站标准，和整个登记的合成件 */
export function staleStandards(input: SharedInput, standards = coreStandards): string[] {
  const found = new Map(coreFamilies(input).map((n) => [n.name, n]));
  return standards.flatMap(({ name }) => {
    const at = found.get(name);
    if (at?.composite) return [name + '：是合成件，整个登记会盖住以后新加进来的成员，改成按成员登记（' + name + '.成员）'];
    if (at?.families.length === 1) return [];
    return [name + '：' + (at ? '已经不是只有一家在用' : '基础的出口已经不导出它') + '，从 coreStandards 删掉这条登记'];
  });
}
