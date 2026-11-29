// 模块表：每个文件属于哪个模块、能用哪些模块。取引用的解析器在 module-refs.ts。
// docs/生成/模块表.md 由 npm run docs:gen 从这里生成（模块的 what、layerNote 和 moduleChecks 是写给它的说明），改了这里重新生成。
// 守规则的检查和各拦什么登记在下面的 moduleChecks。
// 后半部分是模块修复的终态（模块、表的主人、地址前缀的主人），和现状并存。

/** 模块里的一层：paths 写法和模块的一样（目录带末尾斜杠，单个文件写全名） */
export type Layer = { name: string; paths: string[] };
/** layers：模块内部从下往上分层，同一模块里只能引同层或下层（module-boundaries 查）；模块的每个文件都要落在某一层，入口 index.ts、pages.ts 可以不登记 */
export type Rule = { name: string; paths: string[]; allow: string[]; layers?: Layer[] };
/** 模块表里的一项：what 是这个模块管什么，layerNote 是分层的说明（分了层的要写），都写进生成的模块表；Markdown 写法，代码名字带反引号 */
export type ModuleRule = Rule & { what: string; layerNote?: string };

// 越往下越基础。paths 按最长前缀匹配；目录写到末尾的斜杠，单个文件写全名。
// allow 和实际用到的一致（module-boundaries 有测试查）：新用到一个模块就在这里加上，不再用了就删掉，生成的模块表跟着重新生成。
export const modules: ModuleRule[] = [
  // 服务端
  {
    name: '基础',
    paths: ['server/core/'],
    allow: ['共用-基础'],
    what: '业务库建表和升级、配置库版本、业务库连接和归档标记（`Store`）、取号、防重复提交、请求身份接口和权限规则、审计、统一报错、归档恢复、流式写出、备份和快照、每日清理、出错记录（`diagnostics/`）；给上层登记用的接口',
    layerNote: '建表、升级和备份共用 SQLite 的只读连接和一致副本。`Store` 使用下层的记录种类登记，归档、审计和删除规则使用 `Store`。其他模块引 `server/core/index.ts`',
    layers: [
      { name: '请求和报错', paths: ['server/core/http/'] },
      { name: '文件校验', paths: ['server/core/files/'] },
      { name: 'SQLite 基础', paths: ['server/core/storage/sqlite/'] },
      { name: '业务库结构', paths: ['server/core/schema/'] },
      { name: '记录种类登记', paths: ['server/core/records/kinds/'] },
      { name: '业务库存储', paths: ['server/core/storage/'] },
      { name: '记录维护', paths: ['server/core/records/'] },
      { name: '备份和配置库', paths: ['server/core/backup/'] },
      { name: '出错记录', paths: ['server/core/diagnostics/'] },
    ],
  },
  { name: '账号', paths: ['server/accounts/'], allow: ['基础', '共用-基础', '共用-账号'],
    what: '登录、会话、账号管理、账号申请和登录记录；地址 `/api/auth`。账号规则和接口表在 `shared/accounts/`；登录页和账号菜单在前端-装配，账号管理页在前端-管理' },
  { name: 'AI接入', paths: ['server/ai/'], allow: ['基础', '共用-基础', '共用-AI'],
    what: '发给 DeepSeek 的唯一出口：地址 `https://api.deepseek.com`、模型 `deepseek-flash` 写死在 `shared/ai/deepseek.ts`，界面不能改。对话和识别用 `/chat/completions`（流式、工具调用，思考档位关、低、高、最高），联网 `/v1/tools/search`、`/v1/tools/fetch`，语音 `/v1/tools/asr`、`/v1/tools/tts`，另有文件接口。回来的 JSON 都经 `transport.ts` 的 `readShaped` 按结构核对，不合报“格式不对”。另管密钥设置、提示词库（`createPromptManagers`；默认内容由用它的模块给：识别的在 `server/import/default-prompts/`，助手的在 `server/assistant/default-prompt.ts`）。没有页面，设置页在前端-管理' },
  { name: '系统资料', paths: ['server/system/'], allow: ['基础', '共用-基础', '共用-系统资料'],
    what: '给助手和管理员查的只读资料：运行日志、读程序代码、使用手册（`GET /api/guide`）；只有助手和装配在用（出错记录是请求关卡和页面上报写的，留在基础）' },
  { name: '删除归档', paths: ['server/lifecycle/'], allow: ['基础', '共用-基础', '共用-业务'],
    what: '通用删除引擎（`/deletions`）、六类档案批量归档恢复（`/<档案>/batch`）与按类型读档案（`records.ts`）；档案读取、归档拦截、删草稿判断与删后重算由各模块登记；没有自己的表' },
  // 业务主线只能往下：客户产品订单 ← 采购库存 ← 单据流转 ← 订单服务 ← 业务总览
  { name: '客户产品订单', paths: ['server/sales/'], allow: ['基础', '删除归档', '共用-基础', '共用-业务'],
    what: '客户和收货厂区、产品和普通订单读写（`sales(store)`）、查重、唛头资料；地址 `/marks`、`/products/:id/marks`' },
  {
    name: '采购库存',
    paths: ['server/operations/'],
    allow: ['基础', '删除归档', '客户产品订单', '共用-基础', '共用-业务'],
    what: '供应商、采购单、库存品和流水、订货单的表、写入规则、基本视图和订料进度（只有自己的数据）；轻量只读 `lookups.ts`（版本号和余额、一笔流水的范围、负库存等）；地址只有 `/suppliers`',
    layerNote: '`ledger/` 放写流水、采购明细和版本号的 `ledger.ts`，三类记录都要用的读取 `repository.ts`，库存品规格，写入共用的权限和版本核对；根目录放服务、路由和删除登记',
    // 层名不用模块名，免得被当成跨模块的层
    layers: [
      { name: '账和读', paths: ['server/operations/ledger/'] },
      { name: '库存品和订货单', paths: ['server/operations/stock/', 'server/operations/batches/'] },
      { name: '采购单', paths: ['server/operations/purchases/'] },
      { name: '服务和路由', paths: ['server/operations/router.ts', 'server/operations/deletion.ts', 'server/operations/service.ts'] },
    ],
  },
  {
    name: '单据流转',
    paths: ['server/flow/'],
    allow: ['基础', '删除归档', '客户产品订单', '采购库存', '共用-基础', '共用-业务'],
    what: '到货、生产任务、完工、送货、采购退货、排程、成品批次、订单状态和已发数量的派生、管理员改数据的连带；采购单、库存品、流水、订货单的完整视图（`FlowService.views`）和保存入口（`FlowService.stock`）；地址 `/flow`、`/purchases`、`/warehouse`、`/order-batches`；单据轻量只读 `document-lookups.ts`',
    layerNote: '`documents/` 放单据的存取、读、关联，财务只读窗口 `finance-facts/` 也在这层。`rules/` 放核对、预览、确认、撤销、订单进度、管理员连带和 `FlowService`；按种类的核对 `FlowService` 要用，也放这里。`stock/` 放采购单、库存品、流水、订货单的完整视图、保存入口、成品批次。`correction/` 放三种更正和编辑说明。根目录放路由、删除登记和跨种类的仓库台账 `daily.ts`',
    layers: [
      { name: '单据存取', paths: ['server/flow/documents/', 'server/flow/finance-facts/'] },
      { name: '规则和服务', paths: ['server/flow/rules/', 'server/flow/stock/'] },
      { name: '按种类', paths: ['server/flow/arrival/', 'server/flow/production/', 'server/flow/delivery/'] },
      { name: '更正', paths: ['server/flow/correction/'] },
      { name: '路由和台账', paths: ['server/flow/daily.ts', 'server/flow/deletion.ts', 'server/flow/router.ts', 'server/flow/stock-router.ts'] },
    ],
  },
  { name: '订单服务', paths: ['server/orders/'], allow: ['基础', '客户产品订单', '采购库存', '单据流转', '删除归档', '共用-业务'],
    what: '客户、产品、订单的保存入口和列表筛选，厂区移除与送货单解除引用、带进度的订单视图、订单状态动作和改单连带协调；地址 `/customers`、`/products`、`/orders`' },
  { name: '业务总览', paths: ['server/overview/'], allow: ['基础', '客户产品订单', '采购库存', '单据流转', '删除归档', '订单服务', '共用-基础', '共用-业务'],
    what: '今日和经营概况、关联记录和修改历史、按模块读记录（`module-records.ts`，数据管理和助手共用）' },
  { name: '财务', paths: ['server/finance/'], allow: ['基础', '单据流转', '共用-基础', '共用-业务', '共用-财务'],
    what: '财务事件、凭证账簿、往来、资金发票、费用资产工资、成本、结账报表。用单据流转只许经只读窗口 `financeFacts`（`module-narrow-refs.test.ts` 查），不调业务服务、不读业务的表；业务不调财务' },
  {
    name: '单据导出',
    paths: ['server/documents/'],
    allow: ['基础', '客户产品订单', '采购库存', '单据流转', '共用-基础', '共用-业务', '共用-单据'],
    what: '采购单、订货单、送货单的 Word/Excel，导出记录，模板设置。送货单材质楞型优先取已出库或留下的明细，待送货取产品档案；导出前核对在 `export-checks.ts`',
  },
  { name: '收件箱', paths: ['server/inbox/'], allow: ['基础', '共用-基础', '共用-收件箱'],
    what: '收件箱（手动添加、粘贴、上传和三家机器人收进来的消息、文件）、转成订单或到货识别（只用传进来的上传和切换类型，不引识别导入）、三家机器人的设置和连接、旧收件清理；地址 `/inbox`' },
  {
    name: '识别导入',
    paths: ['server/import/'],
    allow: ['基础', '客户产品订单', 'AI接入', '单据流转', '共用-基础', '共用-业务', '共用-AI', '共用-识别'],
    what: 'AI 导入工作区、订单和到货单识别、正式导入',
  },
  {
    name: '数据管理',
    paths: ['server/admin/'],
    allow: ['基础', '采购库存', '单据流转', '删除归档', '订单服务', '业务总览', '识别导入', '共用-基础', '共用-业务', '共用-管理'],
    what: '初始化、本机管理员改业务数据、工作区管理；没有自己的表。命令入口 `DataManagementService.execute`；读记录在 `managed-records.ts`（录入结构 `inputSchemas`），保存在 `managed-save.ts`：补丁里录入结构不收的栏目拒收（明细、纸板资料也逐层查），照读出来原样带回的算出值（已发数量、金额）放过；已生效的单据只走说明编辑和更正。用识别导入只引类型：识别导入的管理对象由装配传进来',
  },
  {
    name: '助手',
    paths: ['server/assistant/'],
    allow: ['基础', '客户产品订单', 'AI接入', '系统资料', '采购库存', '单据流转', '删除归档', '订单服务', '业务总览', '财务', '单据导出', '收件箱', '识别导入', '数据管理', '*共用'],
    what: '对话内核、工具注册表和命令目录、确认卡片、长期记忆、看页面、语音',
  },
  { name: '装配', paths: ['server/'], allow: ['*'],
    what: '启动、挂路由、请求关卡、命令行入口，可以引用全部；只算服务端根目录的文件，新建的子目录要登记进别的模块' },
  { name: '共用-基础', paths: ['shared/core/'], allow: [],
    what: '前后端共用的基础代码，和服务端同一套分法；全站页面地址引擎 `shared/core/pages.ts`、权限与级别也在这里' },
  { name: '共用-账号', paths: ['shared/accounts/'], allow: ['共用-基础'],
    what: '账号登录、申请、密码规则与接口表' },
  {
    name: '共用-业务',
    paths: ['shared/business/'],
    allow: ['共用-基础'],
    what: '业务主线（客户产品订单到业务总览）的共用代码',
    layerNote: '和服务端业务主线的层对应：文件所在的子目录决定它的层。每层对应一个服务端模块，对应模块只能用同层和下层的文件。经 `shared/business/index.ts` 引的名字按来源文件算层，看不出名字的引用（`import * as`、不带名字的 `import(…)`）直接报。删除归档层放删除的请求和叫法（`deletion-*.ts`）、批量归档接口表 `lifecycle-api.ts`、能删能管的记录种类 `data-management-modules.ts`',
    layers: [
      { name: '客户产品订单', paths: ['shared/business/sales/'] },
      { name: '采购库存', paths: ['shared/business/operations/'] },
      { name: '单据流转', paths: ['shared/business/flow/'] },
      { name: '删除归档', paths: ['shared/business/lifecycle/'] },
      { name: '订单服务', paths: ['shared/business/orders/'] },
      { name: '业务总览', paths: ['shared/business/overview/'] },
    ],
  },
  { name: '共用-财务', paths: ['shared/finance/'], allow: ['共用-基础'], what: '财务的共用代码' },
  { name: '共用-单据', paths: ['shared/documents/'], allow: ['共用-基础', '共用-业务'], what: '单据导出的共用代码' },
  { name: '共用-AI', paths: ['shared/ai/'], allow: ['共用-基础'], what: 'AI 接入的共用代码' },
  { name: '共用-系统资料', paths: ['shared/system/'], allow: ['共用-基础'], what: '系统资料的共用代码' },
  { name: '共用-收件箱', paths: ['shared/inbox/'], allow: ['共用-基础'], what: '收件箱的共用代码：来源、状态、机器人设置的取值和叫法，接口表' },
  { name: '共用-识别', paths: ['shared/import/'], allow: ['共用-基础', '共用-业务', '共用-AI'], what: '识别导入的共用代码' },
  { name: '共用-管理', paths: ['shared/admin/'], allow: ['共用-基础', '共用-业务'], what: '数据管理的共用代码' },
  { name: '共用-助手', paths: ['shared/assistant/'], allow: ['共用-基础', '共用-账号', '共用-业务', '共用-财务', '共用-AI'], what: '助手的共用代码' },
  // 前端：和服务端同样分模块，能用的共用代码不超过服务端对应的模块；都不能引用服务端代码。
  { name: '前端-基础', paths: ['src/ui/'], allow: ['共用-基础'],
    what: '通用组件、请求、插槽、事件、样式变量；可请求账号接口，用 `/auth/state` 读取登录状态和更新页面凭证' },
  { name: '前端-系统资料', paths: ['src/system/'], allow: ['前端-基础', '共用-基础', '共用-系统资料'], what: '使用说明页' },
  { name: '前端-单据导出', paths: ['src/documents/'], allow: ['前端-基础', '共用-基础', '共用-单据'],
    what: '单据导出的前端：导出窗、模板设置、文件交付。排在业务下面（业务页面嵌它的导出窗），业务页面和助手经它的 `index.ts`、`pages.ts` 用；能用的共用代码不超过服务端单据导出' },
  {
    name: '前端-业务',
    paths: ['src/records/', 'src/recordkit/', 'src/flow/', 'src/warehouse/', 'src/operations/', 'src/editors/', 'src/marks/'],
    allow: ['前端-基础', '前端-单据导出', '共用-基础', '共用-业务', '共用-单据'],
    what: '业务主线（客户产品订单到业务总览）的页面合成的一个模块',
    layerNote: '按界面角色分层，只往下用：上层嵌下层的窗口，下层要打开上层的页面用页面地址，不引上层的代码。单据在采购仓储下面（采购、仓储页面要显示到货单、送货单，单据窗口用不着采购窗口），和服务端业务主线的顺序不同',
    layers: [
      { name: '业务公共件', paths: ['src/recordkit/', 'src/marks/', 'src/editors/'] },
      { name: '单据', paths: ['src/flow/'] },
      { name: '采购仓储', paths: ['src/operations/', 'src/warehouse/'] },
      { name: '页面', paths: ['src/records/'] },
    ],
  },
  { name: '前端-收件箱', paths: ['src/inbox/'], allow: ['前端-基础', '共用-基础', '共用-收件箱'],
    what: '收件箱页、消息接入设置（设置总页里的一栏）；收件箱页的转订单窗走插槽，由识别导入填' },
  { name: '前端-财务', paths: ['src/finance/'], allow: ['前端-基础', '共用-基础', '共用-财务'], what: '财务页面（单独打包）' },
  {
    name: '前端-识别',
    paths: ['src/import/'],
    allow: ['前端-基础', '前端-业务', '共用-基础', '共用-业务', '共用-AI', '共用-识别'],
    what: '识别导入的页面；收件箱页的转订单窗（`InboxOrderDialog`，经插槽填进收件箱页）',
  },
  {
    name: '前端-管理',
    paths: ['src/admin/'],
    allow: ['前端-基础', '前端-业务', '共用-基础', '共用-账号', '共用-业务', '共用-管理', '共用-AI'],
    what: '数据管理页面，也放账号管理页、AI 接入的模型和提示词设置页，所以还能用共用-账号、共用-AI；可请求账号接口',
  },
  {
    name: '前端-助手',
    paths: ['src/assistant/'],
    allow: ['前端-基础', '前端-业务', '前端-单据导出', '共用-基础', '共用-业务', '共用-AI', '共用-助手'],
    what: '助手的前端，直接用前端-单据导出；可请求账号接口',
  },
  { name: '前端-装配', paths: ['src/', 'src/mobile/'], allow: ['前端-*', '*共用'],
    what: '`src/` 根目录和手机导航：入口、导航、登录、账号菜单、设置总页、插槽装配，把各模块的页面装起来' },
];

/** 守模块规则的检查和各拦什么（写进生成的模块表）；tests/checks/ 下 module- 开头的检查都要登记在这里 */
export const moduleChecks: { file: string; blocks: string }[] = [
  { file: 'tests/checks/module-boundaries.test.ts', blocks: '只往下用、只走 `index.ts`、没有循环、模块内的层' },
  { file: 'tests/checks/module-api-owners.test.ts', blocks: '前端只请求能用的模块的地址；地址前缀归属 `apiOwners`（取现在的主人）' },
  { file: 'tests/checks/module-table-owners.test.ts', blocks: '表只由主人写，表的主人 `tableOwners`、`tablePrefixOwners`（取现在的主人）' },
  { file: 'tests/checks/css-modules.test.ts', blocks: '样式只用本模块和能用的模块的类名、本层和下层的' },
  { file: 'tests/checks/module-narrow-refs.test.ts', blocks: '财务经 `financeFacts` 读业务；订单服务调用 `updateProduct`，同一保存点同步成品库存' },
  { file: 'tests/checks/module-test-entries.test.ts', blocks: '测试只经入口引模块' },
  { file: 'tests/checks/module-names.test.ts', blocks: '登记用的模块名和模块表一致' },
  { file: 'tests/checks/module-final-map.test.ts', blocks: '终态登记自己对得上：只往下用、没有循环、每张表和每个地址前缀一个主人、每个文件都落进终态的模块' },
  { file: 'tests/checks/module-own-tables.test.ts', blocks: '按终态：SQL 只碰自己模块的表，往下读也不行（基线只许变小）' },
  { file: 'tests/checks/module-core-clean.test.ts', blocks: '按终态：基础和共用-基础里没有别的模块的表名和业务结构（基线只许变小）' },
  { file: 'tests/checks/module-own-apis.test.ts', blocks: '按终态：页面只请求自己模块的地址（基线只许变小）' },
  { file: 'tests/checks/module-exports.test.ts', blocks: '出口表：每个模块对外导出哪些名字、各被谁用，生成 `docs/生成/出口表.md`；没人用的报错、出口个数只许变小（基线）' },
  { file: 'tests/checks/module-registries.test.ts', blocks: '下层留的登记口子全部登记在清单、定义和写法核对清楚、没人用或过期报错，自动生成进 `docs/生成/模块表.md`' },
  { file: 'tests/checks/module-baseline.test.ts', blocks: '基线工具自己：新出现的、修好没改小的都报，更新只改小，已有的基线缺了不重建' },
];

/** 模块表、层表里的一项路径管不管这个文件：目录按前缀，单个文件要全名相同 */
export const covers = (p: string, f: string) => (p.endsWith('/') ? f.startsWith(p) : f === p);
/** 文件按最长前缀落到的那一项：模块和它登记的路径；不在任何模块的路径下（tests、根目录的配置）是 undefined */
export const matchOf = (f: string): { m: Rule; p: string } | undefined =>
  modules
    .flatMap((m) => m.paths.map((p) => ({ m, p })))
    .filter(({ p }) => covers(p, f))
    .sort((a, b) => b.p.length - a.p.length)[0];
/** 文件属于哪个模块；不在任何模块的路径下（tests、根目录的配置）是 undefined */
export const moduleOf = (f: string): Rule | undefined => matchOf(f)?.m;
/** 模块 from 能不能用模块 to（* 是全部，前端-* 是前端的全部，*共用 是共用的全部） */
export const canUse = (from: Rule, to: Rule) =>
  from.allow.includes('*') ||
  (from.allow.includes('前端-*') && to.name.startsWith('前端-')) ||
  from.allow.includes(to.name) ||
  (from.allow.includes('*共用') && to.name.startsWith('共用'));
/** 文件在模块的第几层（0 是最下层）；模块没分层、或文件没登记进任何一层是 undefined */
export const layerOf = (f: string, rule: Rule | undefined = moduleOf(f)): number | undefined => {
  const i = rule?.layers?.findIndex((l) => l.paths.some((p) => covers(p, f))) ?? -1;
  return i < 0 ? undefined : i;
};
/** server、shared、src 下的文件属于哪个模块；没登记进模块表就让测试失败 */
export const ownerModule = (f: string): Rule => {
  const m = moduleOf(f);
  if (!m) throw new Error(f + ' 没有登记进 tests/checks/module-map.ts 的模块表');
  return m;
};
/**
 * pages.ts 之外另立的按需加载入口：别的模块只用页面里的一小段、不该连带下载整套页面时才登记，写明理由。
 * 和 pages.ts 一样只许 import()、只列自己模块的东西。
 */
export const lazyEntries: { file: string; why: string }[] = [
  {
    file: 'src/finance/related-pages.ts',
    why:
      '订单、送货、到货详情里的财务段：业务页面用，走 pages.ts 会把整套财务页面一起下载；' +
      '在 pages.ts 里给整套页面再套一层 lazy 会让页面变成两层按需加载、入口名不对应实际组件，' +
      '新开一个顶层目录放一个组件又要把财务模块拆到两个目录，都比登记一个入口更绕',
  },
];
/** 按需加载的入口：各模块的 pages.ts 和上面登记的 */
export const isLazyEntry = (t: string) => /^src\/[a-z]+\/pages\.ts$/.test(t) || lazyEntries.some((e) => e.file === t);
/** 模块的对外接口文件：index.ts，按需加载的入口 */
export const isEntry = (t: string) => /^(server|shared|src)\/[a-z]+\/(index|pages)\.ts$/.test(t) || isLazyEntry(t);

// ---------- 终态：模块修复（docs/计划/模块修复.md）要改成的样子 ----------
// 和上面的现状并存：现有检查按现状查（表和地址的主人取 now ?? owner），按终态查的检查取 owner；
// module-final-map.test.ts 查这里自己对得上。

/** 终态的一个模块，按从下往上排；tableNote、pages、change 写进生成的模块表 */
export type FinalModule = {
  name: string;
  layer: number;
  /** 直接用的模块，不写基础（每个模块都用基础）；装配写 ['*'] */
  uses: string[];
  tableNote: string;
  pages: string;
  change: string;
  /** 现在的哪些目录、文件归它（写法同 modules，最长前缀；还没搬的目录先登记给终态的主人） */
  paths: string[];
};
// src 里几个混着几家页面的目录：整目录先给一家，看名字和内容只属于另一家的文件逐个登记给那一家；
// 同时做着几家事的留在目录的主人下，用“混放，第 8 批拆”的注释点名。
/** 同一个目录下的几个文件 */
const inDir = (dir: string, names: string) => names.split(' ').map((n) => dir + n);
const businessThree = ['客户产品订单', '采购库存', '单据流转'];

export const finalModules: FinalModule[] = [
  { name: '基础', layer: 0, uses: [], tableNote: '审计、取号、归档标记、升级记录、防重复提交、出错记录',
    pages: '公共件（按钮、表格、请求、插槽、事件）；`/diagnostics`',
    change: '业务名词搬走；地址叫法、取号用的表改由模块登记；前端-基础并进来',
    paths: ['server/core/', 'shared/core/', 'src/ui/'] },
  { name: '账号', layer: 1, uses: [], tableNote: '账号、会话、登录记录、申请',
    pages: '账号管理；`/auth`', change: '账号管理页从前端-管理搬回',
    paths: ['server/accounts/', 'shared/accounts/', ...inDir('src/admin/', 'AccountDetail.tsx AccountDialogs.tsx AccountManagement.tsx'),
      ...inDir('src/admin/', 'AccountTables.tsx account-api.ts account-confirms.ts useAccounts.ts accounts.css')] },
  { name: 'AI接入', layer: 1, uses: [], tableNote: 'AI 设置、提示词',
    pages: '模型和提示词设置；`/ai/settings`、`/ai/prompt-modules`',
    change: '设置页搬回；提示词清单改由使用方登记',
    paths: ['server/ai/', 'shared/ai/',
      ...inDir('src/admin/', 'AiKeyParts.tsx AiSettingsPage.tsx AiSettingsSections.tsx PromptEditor.tsx'),
      ...inDir('src/admin/', 'PromptSettingsPage.tsx ai-settings-words.ts ai-settings.css prompts.css'),
      ...inDir('src/admin/', 'useAiSettings.ts usePromptPresets.ts settings-api.ts')] },
  { name: '系统资料', layer: 1, uses: [], tableNote: '无', pages: '使用说明；`/guide`', change: '不变',
    paths: ['server/system/', 'shared/system/', 'src/system/'] },
  { name: '收件箱', layer: 1, uses: [], tableNote: '收件箱消息、文件、机器人设置',
    pages: '收件箱页、消息接入设置；`/inbox`', change: '新：从识别导入拆出',
    paths: ['server/inbox/', 'shared/inbox/', 'src/inbox/'] },
  { name: '删除归档', layer: 1, uses: [], tableNote: '无（用基础的归档标记）',
    pages: '归档页、各处删除窗；`/deletions`、`/<档案>/batch`',
    change: '变通用引擎：能不能删、能不能归档、删完重算由表的主人登记',
    paths: ['server/lifecycle/', 'shared/business/lifecycle/', 'src/records/TrashPage.tsx',
      ...inDir('src/recordkit/', 'DatabaseDeleteDialog.tsx DeletionImpact.tsx deletion-impact.ts deletion-retry.ts'),
      'src/recordkit/lifecycle.ts'] },
  { name: '客户产品订单', layer: 2, uses: ['删除归档'], tableNote: '客户、厂区、产品、订单、订单明细、唛头',
    pages: '订单、客户、产品页，唛头；`/customers`、`/products`、`/orders`、`/marks`',
    change: '订单服务并进来，保存入口只剩一个；结构从共用-基础搬回',
    // shared/business/index.ts 是共用-业务的入口，第 9 批拆掉，先挂在最下面的业务模块
    // 混放，第 8 批拆：src/editors/editor-api.ts；src/recordkit/ 的 catalog-api.ts、useCatalog.ts、record-api.ts、
    // record-meta.ts、launch.ts、kit.css、sales.css、index.ts
    paths: ['server/sales/', 'server/orders/', 'shared/business/sales/', 'shared/business/orders/',
      'shared/business/index.ts', 'src/editors/', 'src/marks/', 'src/recordkit/',
      ...inDir('src/records/', 'Chain.tsx OrderDetail.tsx PartyProductDetails.tsx RelatedOrderList.tsx'),
      ...inDir('src/records/', 'KindRecords.tsx RecordEditors.tsx RecordsToolbar.tsx'),
      ...inDir('src/records/', 'useRecordLists.ts useListFilters.ts')] },
  { name: '采购库存', layer: 3, uses: ['客户产品订单', '删除归档'],
    tableNote: '供应商、采购单、采购明细、库存品、流水、订货单',
    pages: '采购单、供应商页，仓储页的库存；`/suppliers`、`/purchases`、`/warehouse`、`/order-batches`',
    change: '地址、完整视图、保存入口从单据流转搬回',
    // 混放，第 8 批拆：src/warehouse/ 的 warehouse.css、warehouse-2.css
    paths: ['server/operations/', 'server/flow/stock/', 'server/flow/stock-router.ts', 'shared/business/operations/',
      ...inDir('shared/business/flow/', 'stock-flow-api.ts stock-flow-views.ts'), 'src/operations/', 'src/warehouse/',
      'src/editors/SupplierEditor.tsx', 'src/recordkit/stock-lookup.ts',
      ...inDir('src/records/', 'PurchasesPage.tsx purchase-page-data.ts PurchaseDetails.tsx PurchasingDetails.tsx'),
      ...inDir('src/records/', 'SuppliersPage.tsx StockPage.tsx MovementsPage.tsx OperationsSummary.tsx'),
      ...inDir('src/records/', 'RecordPageBody.tsx page-state.tsx useRecordPage.ts useOperationsEditor.tsx')] },
  { name: '单据流转', layer: 4, uses: ['客户产品订单', '采购库存', '删除归档'], tableNote: '单据、单据关联、原件、采购退货',
    pages: '生产管理，仓储页的到货和送货；`/flow`、`/flow/sources/:id/file`', change: '只管单据',
    paths: ['server/flow/', 'shared/business/flow/', 'src/flow/', 'src/recordkit/quantity.ts',
      ...inDir('src/warehouse/', 'DeliveryPlanDialog.tsx DeliveryPlanGroup.tsx DeliveryPlanNotes.tsx delivery-plan.ts'),
      ...inDir('src/warehouse/', 'ReadyToShip.tsx BatchReceiveDialog.tsx PendingBatches.tsx WarehouseHeading.tsx'),
      ...inDir('src/warehouse/', 'WarehouseRecords.tsx WarehouseTable.tsx warehouse-list.ts'),
      ...inDir('src/warehouse/', 'useWarehouseData.ts useWarehouseList.ts useWarehouseView.ts')] },
  { name: '识别导入', layer: 5, uses: ['AI接入', '收件箱', '客户产品订单', '采购库存', '单据流转'],
    tableNote: '识别工作区、导入记录、识别失败记录',
    pages: 'AI 导入页、到货页的识别；`/ai/imports`、`/flow/sources`', change: '正式导入走客户产品订单的保存入口',
    paths: ['server/import/', 'shared/import/', 'src/import/'] },
  { name: '业务总览', layer: 5, uses: businessThree, tableNote: '无',
    pages: '今日页、关联记录、修改历史；`/business`、`/dashboard`', change: '名称、计数问主人，不直接查表',
    // 混放，第 8 批拆（都在 src/records/）：BulkActions.tsx、BusinessRecords.tsx、OperationsPage.tsx、RecordPages.tsx、
    // RecordPanel.tsx、RecordSelectionBar.tsx、RecordTable.tsx、SortHead.tsx、list-api.ts、order-production.ts、
    // order-step.ts、record-action-lists.ts、record-columns.tsx、record-dialogs.tsx、record-filters.ts、record-rows.ts、
    // useRecordActions.tsx、useRecordSelection.ts、records.css、records-2.css、index.ts、pages.ts
    paths: ['server/overview/', 'shared/business/overview/', 'src/records/', 'src/recordkit/RecordContext.tsx'] },
  { name: '单据导出', layer: 5, uses: businessThree, tableNote: '导出记录、模板设置',
    pages: '导出窗、模板设置；`/documents`', change: '两处重复合掉',
    paths: ['server/documents/', 'shared/documents/', 'src/documents/'] },
  { name: '财务取数', layer: 5, uses: businessThree, tableNote: '无', pages: '无，只给财务',
    change: '新：从单据流转搬出，把业务的状态、编码翻成财务叫法',
    paths: ['server/flow/finance-facts/'] },
  { name: '财务', layer: 6, uses: ['财务取数'], tableNote: '`fin_` 开头的表',
    pages: '财务各页；`/finance`', change: '只认财务取数一个门',
    paths: ['server/finance/', 'shared/finance/', 'src/finance/'] },
  { name: '数据管理', layer: 6, uses: [...businessThree, '业务总览', '识别导入', '删除归档', '账号'], tableNote: '无',
    pages: '数据管理、初始化；`/management`', change: '基本不变',
    paths: ['server/admin/', 'shared/admin/', 'src/admin/', 'server/overview/module-records.ts'] },
  { name: '助手', layer: 7,
    uses: [...businessThree, '业务总览', '删除归档', '收件箱', '财务', '单据导出', '识别导入', '数据管理', '系统资料', 'AI接入'],
    tableNote: '助手会话、记忆、工具设置', pages: '助手面板；`/assistant`', change: '基本不变',
    paths: ['server/assistant/', 'shared/assistant/', 'src/assistant/'] },
  { name: '装配', layer: 8, uses: ['*'], tableNote: '无', pages: '导航、登录页、设置总页、插槽装配；`/health`',
    change: '前端-装配并进来', paths: ['server/', 'src/', 'src/mobile/'] },
];

/** 主人：owner 是终态的；now 是现在的主人，和终态不同才写（按现状查的检查取 now ?? owner） */
type Owned = { owner: string; now?: string; note?: string };
const ownerAt = (o: Owned, when: 'final' | 'now') => (when === 'now' ? (o.now ?? o.owner) : o.owner);

/** 表的主人（tables 空格分开）；整个前缀归一家的写在 tablePrefixOwners */
export const tableOwners: (Owned & { tables: string })[] = [
  { owner: '基础', tables: 'business_audit schema_migrations operation_requests number_sequences' },
  { owner: '基础', tables: 'record_lifecycle permanent_record_deletions' },
  // 出错记录库（单独的 logs/problems.sqlite，server/core/diagnostics/problem-log.ts）
  { owner: '基础', tables: 'recent_problems' },
  { owner: '账号', tables: 'users auth_events auth_sessions account_requests' },
  { owner: '采购库存', tables: 'suppliers purchases purchase_lines stock_items stock_movements' },
  { owner: '采购库存', tables: 'stock_movement_revisions order_batches order_batch_purchases' },
  // flow_ 开头的都归单据流转
  { owner: '单据流转', tables: 'purchase_returns' },
  { owner: '客户产品订单', tables: 'customers customer_sites products orders order_lines product_marks mark_files' },
  { owner: '识别导入', tables: 'import_executions workspaces recognition_failures' },
  { owner: '收件箱', tables: 'inbox_files inbox_items bots' },
  // 导出记录（文件内容和交付状态）、单据模板设置；订货批次的 export_id 指向导出记录，采购库存只存编号不读这张表
  { owner: '单据导出', tables: 'document_exports document_template_settings' },
  { owner: 'AI接入', tables: 'prompt_settings ai_settings' },
  // assistant_ 开头的都归助手
  { owner: '助手', tables: 'tool_settings tool_settings_revision' },
];
export const tablePrefixOwners: (Owned & { prefix: string })[] = [
  { prefix: 'fin_', owner: '财务' }, { prefix: 'flow_', owner: '单据流转' },
  { prefix: 'assistant_', owner: '助手' },
];

/** 后端地址前缀的主人（最具体的前缀算数，见 apiOwner） */
export const apiOwners: (Owned & { prefix: string })[] = [
  { prefix: '/auth', owner: '账号' },
  // 页面报错上报进出错记录库（server/core/diagnostics/page-problems.ts）
  { prefix: '/diagnostics', owner: '基础' },
  // 使用手册（server/system/user-manual.ts），“使用说明”页读
  { prefix: '/guide', owner: '系统资料' },
  { prefix: '/business', owner: '业务总览' }, { prefix: '/dashboard', owner: '业务总览' },
  { prefix: '/customers', owner: '客户产品订单', now: '订单服务' },
  { prefix: '/products', owner: '客户产品订单', now: '订单服务' },
  { prefix: '/orders', owner: '客户产品订单', now: '订单服务' },
  // 产品详情里的唛头由客户产品订单挂路由。
  { prefix: '/marks', owner: '客户产品订单' }, { prefix: '/products/:id/marks', owner: '客户产品订单' },
  { prefix: '/suppliers', owner: '采购库存' },
  // 采购单、库存品和流水、订货单（含登记到货）回答带单据的内容，现在在单据流转（server/flow/stock-router.ts）
  { prefix: '/purchases', owner: '采购库存', now: '单据流转' },
  { prefix: '/warehouse', owner: '采购库存', now: '单据流转' },
  { prefix: '/order-batches', owner: '采购库存', now: '单据流转' },
  { prefix: '/flow', owner: '单据流转' },
  // 删除（server/lifecycle/deletion-router.ts）和六类档案的批量归档、恢复（server/lifecycle/lifecycle-router.ts）在删除归档
  { prefix: '/deletions', owner: '删除归档' },
  { prefix: '/customers/batch', owner: '删除归档' }, { prefix: '/products/batch', owner: '删除归档' },
  { prefix: '/orders/batch', owner: '删除归档' }, { prefix: '/suppliers/batch', owner: '删除归档' },
  { prefix: '/purchases/batch', owner: '删除归档' }, { prefix: '/stock_items/batch', owner: '删除归档' },
  // 送货单原件的上传、列表、读识别结果、AI 识别在识别导入；看原件文件在单据流转（原件表归单据流转）
  { prefix: '/flow/sources', owner: '识别导入' },
  { prefix: '/flow/sources/:id/file', owner: '单据流转' },
  { prefix: '/documents', owner: '单据导出' }, { prefix: '/finance', owner: '财务' },
  { prefix: '/ai/imports', owner: '识别导入' },
  { prefix: '/inbox', owner: '收件箱' },
  { prefix: '/ai/settings', owner: 'AI接入' }, { prefix: '/ai/prompt-modules', owner: 'AI接入' },
  { prefix: '/management', owner: '数据管理' },
  // 健康检查（server/app.ts 内联，启动脚本和 shared/core/account-scope.ts 用）；前端模块都不该请求它
  { prefix: '/health', owner: '装配' },
  { prefix: '/assistant', owner: '助手' },
];

/** 装配的这两项只管根目录的文件（现状同样，module-boundaries.test.ts 查）；src/mobile/ 单独登记着 */
const rootOnly = ['server/', 'src/'];
/**
 * 文件按最长前缀落到的终态模块；server/、src/ 下没登记的子目录是 undefined，不会悄悄变成装配。
 * list 只有回归样例会换。
 */
export const finalModuleOf = (f: string, list = finalModules): FinalModule | undefined =>
  list
    .flatMap((m) => m.paths.map((p) => ({ m, p })))
    .filter(({ p }) => covers(p, f) && (!rootOnly.includes(p) || f.split('/').length === 2))
    .sort((a, b) => b.p.length - a.p.length)[0]?.m;
/** 表的主人；没登记是 undefined */
export const tableOwner = (t: string, when: 'final' | 'now'): string | undefined => {
  // SQLite 自己的自增计数表：只有升级执行器（server/core/schema/upgrade.ts）在重建表以后把计数补回去，业务代码只读
  if (t === 'sqlite_sequence') return '基础';
  const found =
    tableOwners.find((o) => o.tables.split(' ').includes(t)) ?? tablePrefixOwners.find((o) => t.startsWith(o.prefix));
  return found && ownerAt(found, when);
};
type ApiOwners = typeof apiOwners;
/** 现状的比法：前缀逐字比，取最长的。现状检查照它判；换成按段比会让原来拦住的地址放行 */
const literalMatch = (path: string, owners: ApiOwners) =>
  owners
    .filter(({ prefix: p }) => path === p || path.startsWith(p + '/') || path.startsWith(p + '?'))
    .sort((a, b) => b.prefix.length - a.prefix.length)[0];
/**
 * 终态的比法：按地址段比，前缀里 :参数 的段配任何一段（字面编号、:id 都算），其余逐字相同；
 * 配上几个取最具体的：段数多的，一样多时逐字相同的段多的。
 */
const segmentMatch = (path: string, owners: ApiOwners) => {
  const got = path.split('?')[0].split('/');
  const literals = (want: string[]) => want.filter((s) => !s.startsWith(':')).length;
  return owners
    .map((o) => ({ o, want: o.prefix.split('/') }))
    .filter(({ want }) => want.every((s, i) => got[i] === s || (s.startsWith(':') && !!got[i])))
    .sort((a, b) => b.want.length - a.want.length || literals(b.want) - literals(a.want))[0]?.o;
};
/** 请求地址的主人；没登记是 undefined。now、final 比法不同，见上面两个函数；owners 只有回归样例会换 */
export const apiOwner = (path: string, when: 'final' | 'now', owners = apiOwners): string | undefined => {
  const found = (when === 'now' ? literalMatch : segmentMatch)(path, owners);
  return found && ownerAt(found, when);
};
