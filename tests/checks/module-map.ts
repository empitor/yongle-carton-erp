// 模块表：每个文件属于哪个模块、能用哪些模块。取引用的解析器在 module-refs.ts。
// docs/生成/模块表.md 由 npm run docs:gen 从这里生成（模块的 what、layerNote 和 moduleChecks 是写给它的说明），改了这里重新生成。
// 守规则的检查和各拦什么登记在下面的 moduleChecks。
// 后半部分是模块修复的终态（模块、表的主人、地址前缀的主人），和现状并存。

/** 模块里的一层：paths 写法和模块的一样（目录带末尾斜杠，单个文件写全名） */
export type Layer = { name: string; paths: string[] };
/** layers：模块内部从下往上分层，同一模块里只能引同层或下层（module-layers 查）；模块的每个文件都要落在某一层，入口 index.ts、pages.ts 可以不登记 */
export type Rule = { name: string; paths: string[]; allow: string[]; layers?: Layer[] };
/** 模块表里的一项：what 是这个模块管什么，layerNote 是分层的说明（分了层的要写），都写进生成的模块表；Markdown 写法，代码名字带反引号 */
export type ModuleRule = Rule & { what: string; layerNote?: string };

// 越往下越基础。paths 按最长前缀匹配；目录写到末尾的斜杠，单个文件写全名。
// allow 和实际用到的一致（module-boundaries 有测试查）：新用到一个模块就在这里加上，不再用了就删掉，生成的模块表跟着重新生成。
export const modules: ModuleRule[] = [
  // 服务端
  {
    name: '基础',
    paths: ['modules/core/server/', 'modules/core/schema/'],
    allow: ['共用-基础'],
    what: '基础表和出错记录库、各模块建表与升级的执行器、配置库版本、业务库连接和归档标记（`Store`）、取号、防重复提交、请求身份接口和权限规则、审计、统一报错、归档恢复、流式写出、备份和快照、每日清理；给上层登记用的接口',
    layerNote: '建表、升级和备份共用 SQLite 的只读连接和一致副本。`Store` 使用下层的记录种类登记，归档、审计和删除规则使用 `Store`。其他模块引 `modules/core/server/index.ts`',
    layers: [
      { name: '请求和报错', paths: ['modules/core/server/http/'] },
      { name: '文件校验', paths: ['modules/core/server/files/'] },
      { name: 'SQLite 基础', paths: ['modules/core/server/storage/sqlite/'] },
      { name: '业务库结构', paths: ['modules/core/schema/', 'modules/core/server/records/kinds/module-names.ts'] },
      { name: '记录种类登记', paths: ['modules/core/server/records/kinds/'] },
      { name: '业务库存储', paths: ['modules/core/server/storage/'] },
      { name: '工具写法', paths: ['modules/core/server/tool-kit/'] },
      { name: '记录维护', paths: ['modules/core/server/records/'] },
      { name: '备份和配置库', paths: ['modules/core/server/backup/'] },
      { name: '出错记录', paths: ['modules/core/server/diagnostics/'] },
      { name: '登记出口', paths: ['modules/core/server/registries.ts'] },
    ],
  },
  { name: '账号', paths: ['modules/accounts/server/', 'modules/accounts/schema/'], allow: ['基础', '共用-基础', '共用-账号'],
    what: '登录、会话、账号管理、账号申请和登录记录；地址 `/api/auth`。账号规则和接口表在 `modules/accounts/shared/`；登录页和账号菜单在前端-装配，账号请求和管理页在前端-账号' },
  { name: 'AI接入', paths: ['modules/ai/server/', 'modules/ai/schema/'], allow: ['基础', '共用-基础', '共用-AI'],
    what: '发给 DeepSeek 的唯一出口：地址 `https://api.deepseek.com`、模型 `deepseek-flash` 写死在 `modules/ai/server/deepseek.ts`，界面不能改。对话和识别用 `/chat/completions`（流式、工具调用，思考档位关、低、高、最高），联网 `/v1/tools/search`、`/v1/tools/fetch`，语音 `/v1/tools/asr`、`/v1/tools/tts`，另有文件接口。回来的 JSON 都经 `transport.ts` 的 `readShaped` 按结构核对，不合报“格式不对”。另管密钥设置、提示词库（`promptPresets`；默认内容由用它的模块给：识别的在 `modules/import/server/default-prompts/`，助手的在 `modules/assistant/server/default-prompt.ts`）。设置页在前端-AI' },
  { name: '系统资料', paths: ['modules/system/server/'], allow: ['基础', '共用-基础', '共用-系统资料'],
    what: '给助手和管理员查的只读资料：运行日志、读程序代码、使用手册（`GET /api/guide`）；只有助手和装配在用（出错记录是请求关卡和页面上报写的，留在基础）' },
  { name: '删除归档', paths: ['modules/lifecycle/server/'], allow: ['基础', '共用-基础', '共用-删除归档'],
    what: '通用删除引擎（`/deletions`）、六类档案批量归档恢复（`/<档案>/batch`）与按类型读档案（`records.ts`）；档案读取、归档拦截、删草稿判断与删后重算由各模块登记；没有自己的表' },
  // 业务主线只能往下：客户产品订单 ← 采购库存 ← 单据流转 ← 业务总览
  { name: '客户产品订单', paths: ['modules/sales/server/', 'modules/sales/schema/'], allow: ['基础', '删除归档', '共用-基础', '共用-客户产品订单'],
    what: '客户和收货厂区、产品和订单唯一保存入口（`saveBusinessRecord`）、只读查询（测试和脚本经 `sales.records(store)`）、列表筛选、带进度的订单视图、订单状态动作、查重、唛头资料；上层连带与进度经 `salesRegistry` 登记；地址 `/customers`、`/products`、`/orders`、`/marks`、`/products/:id/marks`' },
  {
    name: '采购库存',
    paths: ['modules/operations/server/', 'modules/operations/schema/'],
    allow: ['基础', '删除归档', '客户产品订单', '共用-基础', '共用-客户产品订单', '共用-采购库存'],
    what: '供应商、采购单、库存品、流水、订货单和成品批次；完整视图与写入走 `OperationsService`，单据事实和连带由单据流转登记；轻量只读 `lookups.ts`；地址 `/suppliers`、`/purchases`、`/warehouse`、`/order-batches`',
    layerNote: '`ledger/` 放写流水、采购明细和版本号的 `ledger.ts`，三类记录都要用的读取 `repository.ts`，库存品规格，写入共用的权限和版本核对；`stock/` 放库存品和成品批次。根目录放完整视图、写入入口、服务、路由和登记；`assistant/` 放交给助手的订货单工具，交给数据管理的记录适配 `admin-records.ts` 在最上一层，`sockets/` 放插座',
    layers: [
      { name: '结构登记', paths: ['modules/operations/schema/', 'modules/operations/server/sockets/'] },
      { name: '账和读', paths: ['modules/operations/server/ledger/', 'modules/operations/server/registry.ts'] },
      { name: '库存品和订货单', paths: ['modules/operations/server/stock/', 'modules/operations/server/batches/'] },
      { name: '采购单', paths: ['modules/operations/server/purchases/'] },
      { name: '完整视图和写入', paths: ['modules/operations/server/stock-views.ts', 'modules/operations/server/stock-entries.ts'] },
      { name: '服务和路由', paths: ['modules/operations/server/router.ts', 'modules/operations/server/deletion.ts', 'modules/operations/server/sales-hooks.ts', 'modules/operations/server/service.ts', 'modules/operations/server/core-hooks.ts'] },
      { name: '交给助手的工具', paths: ['modules/operations/server/assistant/'] },
      { name: '交给数据管理的记录适配', paths: ['modules/operations/server/admin-records.ts'] },
    ],
  },
  {
    name: '单据流转',
    paths: ['modules/flow/server/', 'modules/flow/schema/'],
    allow: ['基础', '删除归档', '客户产品订单', '采购库存', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转'],
    what: '到货、生产任务、完工、送货、采购退货、排程、订单状态和已发数量的派生、管理员改数据的连带；给采购库存登记单据事实与连带；地址 `/flow`；单据轻量只读 `document-lookups.ts`',
    layerNote: '`documents/` 放单据的存取、读、关联。`rules/` 放核对、预览、确认、撤销、订单进度、管理员连带和 `FlowService`；按种类的核对 `FlowService` 要用，也放这里。`correction/` 放三种更正和编辑说明。根目录放路由、删除登记、客户产品订单与采购库存钩子登记和跨种类的仓库台账 `daily.ts`；`assistant/` 放交给助手的工具，交给数据管理的记录适配 `admin-records.ts` 在最上一层，`sockets/` 放插座',
    layers: [
      { name: '结构登记', paths: ['modules/flow/schema/', 'modules/flow/server/sockets/'] },
      { name: '单据存取', paths: ['modules/flow/server/documents/'] },
      { name: '规则和服务', paths: ['modules/flow/server/rules/'] },
      { name: '按种类', paths: ['modules/flow/server/arrival/', 'modules/flow/server/production/', 'modules/flow/server/delivery/'] },
      { name: '更正', paths: ['modules/flow/server/correction/'] },
      { name: '路由和台账', paths: ['modules/flow/server/daily.ts', 'modules/flow/server/deletion.ts', 'modules/flow/server/sales-hooks.ts', 'modules/flow/server/router.ts', 'modules/flow/server/operations-hooks.ts', 'modules/flow/server/core-hooks.ts'] },
      { name: '交给助手的工具', paths: ['modules/flow/server/assistant/'] },
      { name: '交给数据管理的记录适配', paths: ['modules/flow/server/admin-records.ts'] },
    ],
  },
  { name: '业务总览', paths: ['modules/overview/server/'], allow: ['基础', '删除归档', '客户产品订单', '采购库存', '单据流转', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-业务总览'],
    what: '今日和经营概况、关联记录和修改历史，经业务模块的只读出口和基础审计登记取数；档案的版本和关联记录的上游档案经删除归档的 `businessRecords` 批读' },
  { name: '财务取数', paths: ['modules/finance-facts/server/'], allow: ['基础', '共用-基础', '共用-财务取数', '共用-采购库存', '共用-单据流转', '客户产品订单', '采购库存', '单据流转'],
    what: '经三家业务模块的只读出口批量取数，把单据状态、种类和流水来源转成财务口径；仅向财务提供 `financeFacts`，无表、无地址' },
  { name: '财务', paths: ['modules/finance/server/', 'modules/finance/schema/'], allow: ['基础', '财务取数', '共用-基础', '共用-财务'],
    what: '财务事件、凭证账簿、往来、资金发票、费用资产工资、成本、结账报表。业务数据经财务取数的 `financeFacts`；业务模块直接依赖由模块检查拦住' },
  {
    name: '单据导出',
    paths: ['modules/documents/server/', 'modules/documents/schema/'],
    allow: ['基础', '采购库存', '单据流转', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-单据'],
    what: '采购单、订货单、送货单的 Word/Excel，导出记录，模板设置，订货批次的来源导出关联（建批次时记下，删批次、初始化时一起清）。送货单材质楞型优先取已出库或留下的明细，待送货取产品档案；导出前核对在 `export-checks.ts`',
  },
  { name: '收件箱', paths: ['modules/inbox/server/', 'modules/inbox/schema/'], allow: ['基础', '共用-基础', '共用-收件箱'],
    what: '收件箱（手动添加、粘贴、上传和三家机器人收进来的消息、文件）、转成订单或到货识别（只用传进来的上传和切换类型，不引识别导入）、从收件新建订单并记下来源订单（只用传进来的新建订单和导入记录读法，不引订单模块）、三家机器人的设置和连接、旧收件清理；地址 `/inbox`' },
  {
    name: '识别导入',
    paths: ['modules/import/server/', 'modules/import/schema/'],
    allow: ['基础', '客户产品订单', 'AI接入', '单据流转', '共用-基础', '共用-客户产品订单', '共用-单据流转', '共用-AI', '共用-识别'],
    what: 'AI 导入工作区、订单和到货单识别、正式导入',
  },
  {
    name: '数据管理',
    paths: ['modules/admin/server/'],
    allow: ['基础', '客户产品订单', '采购库存', '单据流转', '删除归档', '共用-基础', '共用-删除归档', '共用-识别', '共用-管理'],
    what: '初始化、本机管理员改业务数据、工作区管理；没有自己的表。命令入口 `DataManagementService.execute`；各业务模块的记录规则（怎么读、补名称、搜、存、改价、筛状态、汇总）写在各自的记录适配，经插座 `salesForAdmin`、`operationsForAdmin`、`flowForAdmin` 交来，在 `modules/admin/server/record-adapters.ts` 接上（通用形状是基础 `toolKit` 的，数据管理这边填的在 `modules/admin/server/record-adapter-types.ts`），不引这三个模块的共用层；数据管理只留通用的读（`managed-records.ts`）和保存（`managed-save.ts`）：补丁里录入结构不收的栏目拒收（明细、纸板资料也逐层查），照读出来原样带回的算出值（已发数量、金额）放过；已生效的单据只走说明编辑和更正。交给助手的 `records.*`、`management.*` 在 `modules/admin/server/assistant/`（插座 `adminForAssistant`）。不引识别导入的服务端：要用的识别导入总入口的形状写在 `modules/admin/server/sockets/admin-needs.ts`（AdminImports），由装配传进来，交给助手的工具经助手给的服务拿',
  },
  {
    name: '助手',
    paths: ['modules/assistant/server/', 'modules/assistant/schema/'],
    allow: ['基础', '客户产品订单', 'AI接入', '系统资料', '采购库存', '单据流转', '业务总览', '财务', '单据导出', '收件箱', '识别导入', '数据管理', '*共用'],
    what: '对话内核、工具注册表和命令目录、确认卡片、长期记忆、看页面、语音',
  },
  { name: '装配', paths: ['server/'], allow: ['*'],
    what: '启动、数据库登记装配（`server/database.ts`）、挂路由、请求关卡、命令行入口，可以引用全部；只算服务端根目录的文件，新建的子目录要登记进别的模块' },
  { name: '共用-基础', paths: ['modules/core/shared/'], allow: [],
    what: '前后端共用的基础代码，和服务端同一套分法；全站页面地址引擎 `modules/core/shared/pages.ts`、权限与级别也在这里' },
  { name: '共用-账号', paths: ['modules/accounts/shared/'], allow: ['共用-基础'],
    what: '账号登录、申请、密码规则与接口表' },
  { name: '共用-删除归档', paths: ['modules/lifecycle/shared/'], allow: ['共用-基础'],
    what: '通用删除归档的共用代码；装配将表主人提供的文案、实体和校验范围登记进来' },
  { name: '共用-客户产品订单', paths: ['modules/sales/shared/'], allow: ['共用-基础'], what: '客户产品订单的共用代码' },
  { name: '共用-采购库存', paths: ['modules/operations/shared/'], allow: ['共用-基础', '共用-客户产品订单'], what: '采购库存的共用代码' },
  { name: '共用-单据流转', paths: ['modules/flow/shared/'], allow: ['共用-基础', '共用-客户产品订单', '共用-采购库存'], what: '单据流转的共用代码' },
  { name: '共用-业务总览', paths: ['modules/overview/shared/'], allow: ['共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转'], what: '业务总览的共用代码' },
  { name: '共用-财务取数', paths: ['modules/finance-facts/shared/'], allow: [], what: '财务取数来源的种类和值' },
  { name: '共用-财务', paths: ['modules/finance/shared/'], allow: ['共用-基础', '共用-财务取数'], what: '财务的共用代码' },
  { name: '共用-单据', paths: ['modules/documents/shared/'], allow: ['共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转'], what: '单据导出的共用代码' },
  { name: '共用-AI', paths: ['modules/ai/shared/'], allow: ['共用-基础'], what: 'AI 接入的共用代码' },
  { name: '共用-系统资料', paths: ['modules/system/shared/'], allow: ['共用-基础'], what: '系统资料的共用代码' },
  { name: '共用-收件箱', paths: ['modules/inbox/shared/'], allow: ['共用-基础'], what: '收件箱的共用代码：来源、状态、机器人设置的取值和叫法，接口表' },
  { name: '共用-识别', paths: ['modules/import/shared/'], allow: ['共用-基础', '共用-客户产品订单', '共用-单据流转', '共用-AI'], what: '识别导入的共用代码' },
  { name: '共用-管理', paths: ['modules/admin/shared/'], allow: ['共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-识别'], what: '数据管理的共用代码' },
  { name: '共用-助手', paths: ['modules/assistant/shared/'], allow: ['共用-基础', '共用-删除归档', '共用-AI'], what: '助手的共用代码' },
  // 前端：和服务端同样分模块，能用的共用代码不超过服务端对应的模块；都不能引用服务端代码。
  { name: '前端-基础', paths: ['modules/core/web/'], allow: ['共用-基础'],
    what: '通用组件、请求、插槽、事件、样式变量；从账号会话服务插槽读取登录状态和更新页面凭证' },
  { name: '前端-账号', paths: ['modules/accounts/web/'], allow: ['前端-基础', '共用-基础', '共用-账号'],
    what: '账号管理页、登录和账号菜单的动作；会话读取接口由装配注入基础插槽' },
  { name: '前端-AI', paths: ['modules/ai/web/'], allow: ['前端-基础', '共用-基础', '共用-AI'],
    what: 'API 配置和提示词页（设置总页里的两个按需加载页签）' },
  { name: '前端-系统资料', paths: ['modules/system/web/'], allow: ['前端-基础', '共用-基础', '共用-系统资料'], what: '使用说明页' },
  // 业务主线的页面和服务端一样只往下用：客户产品订单 ← 采购库存 ← 单据流转 ← 业务总览；拼起来的页面走基础的插槽
  { name: '前端-删除归档', paths: ['modules/lifecycle/web/'], allow: ['前端-基础', '共用-基础', '共用-删除归档'],
    what: '归档页、删除窗和删除影响；归档恢复的执行服务 `recordLifecycle` 经插槽给各业务列表' },
  { name: '前端-客户产品订单', paths: ['modules/sales/web/'], allow: ['前端-基础', '前端-删除归档', '共用-基础', '共用-客户产品订单'],
    what: '订单、客户、产品页和编辑窗，唛头；订单编辑窗另有按需加载的小入口 `editor-pages.ts`' },
  { name: '前端-采购库存', paths: ['modules/operations/web/'],
    allow: ['前端-基础', '前端-删除归档', '前端-客户产品订单', '共用-基础', '共用-客户产品订单', '共用-采购库存'],
    what: '采购单、供应商页，仓储页的库存、流水和订货单；仓储页的到货和送货经插槽由单据流转填' },
  { name: '前端-单据流转', paths: ['modules/flow/web/'],
    allow: ['前端-基础', '前端-删除归档', '前端-客户产品订单', '前端-采购库存', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转'],
    what: '生产管理页、到货送货完工单的编辑核对和更正，仓储页的到货和送货、安排送货和登记到货窗' },
  { name: '前端-单据导出', paths: ['modules/documents/web/'], allow: ['前端-基础', '前端-采购库存', '共用-基础', '共用-单据'],
    what: '单据导出的前端：导出窗（送货、采购、订货单同一个插槽）、模板设置、文件交付；订货单数据和到货安排用前端-采购库存；能用的共用代码不超过服务端单据导出' },
  { name: '前端-业务总览', paths: ['modules/overview/web/'],
    allow: ['前端-基础', '前端-客户产品订单', '前端-采购库存', '前端-单据流转', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-业务总览'],
    what: '今日页、关联记录和修改历史；关联记录窗、详情里的关联段经插槽给各业务页面' },
  { name: '前端-收件箱', paths: ['modules/inbox/web/'], allow: ['前端-基础', '共用-基础', '共用-收件箱'],
    what: '收件箱页、消息接入设置（设置总页里的一栏）；收件箱页的转订单窗走插槽，由识别导入填' },
  { name: '前端-财务', paths: ['modules/finance/web/'], allow: ['前端-基础', '共用-基础', '共用-财务'], what: '财务页面（单独打包）' },
  {
    name: '前端-识别',
    paths: ['modules/import/web/'],
    allow: ['前端-基础', '前端-客户产品订单', '前端-采购库存', '前端-单据流转', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-AI', '共用-识别'],
    what: '识别导入的页面；收件箱页的转订单窗（`InboxOrderDialog`，经插槽填进收件箱页）。比服务端识别导入多用共用-采购库存：导入预览的规格写法（`specLine`）',
  },
  {
    name: '前端-管理',
    paths: ['modules/admin/web/'],
    allow: ['前端-基础', '前端-采购库存', '前端-单据流转', '共用-基础', '共用-客户产品订单', '共用-采购库存', '共用-单据流转', '共用-管理'],
    what: '本机管理员的数据管理窗口，以及超级管理员模式的窗口和横幅；切换模式的动作由装配传入',
  },
  {
    name: '前端-助手',
    paths: ['modules/assistant/web/'],
    allow: ['前端-基础', '前端-删除归档', '前端-单据导出', '共用-基础', '共用-删除归档', '共用-客户产品订单', '共用-采购库存', '共用-AI', '共用-助手'],
    what: '助手的前端，直接用前端-单据导出；通过基础的会话读取核对录音账号',
  },
  { name: '前端-装配', paths: ['src/', 'src/mobile/', 'shared/business-pages/', 'shared/business-management/'], allow: ['前端-*', '*共用'],
    what: '`src/` 根目录和手机导航：入口、导航、登录、账号菜单、设置总页、插槽装配，把各模块的页面装起来' },
];

/** 守模块规则的检查和各拦什么（写进生成的模块表）；tests/checks/ 下 module- 开头的检查都要登记在这里 */
export const moduleChecks: { file: string; blocks: string }[] = [
  { file: 'tests/checks/module-boundaries.test.ts', blocks: '模块之间只按登记方向引用、只走出口、没有循环' },
  { file: 'tests/checks/module-layers.test.ts', blocks: '跨终态模块只往下用，前端按所属模块使用共用代码，模块内部不越层；共用层只走其他模块出口，服务端按终态 uses 引用（基线只许变小）' },
  { file: 'tests/checks/module-api-owners.test.ts', blocks: '前端只请求能用的模块的地址；地址前缀归属 `apiOwners`（取现在的主人）' },
  { file: 'tests/checks/module-table-owners.test.ts', blocks: '表只由主人写，表的主人 `tableOwners`、`tablePrefixOwners`（取现在的主人）' },
  { file: 'tests/checks/css-modules.test.ts', blocks: '样式只用本模块和能用的模块的类名、本层和下层的' },
  { file: 'tests/checks/module-narrow-refs.test.ts', blocks: '财务经 `financeFacts` 取得业务数据和口径。按符号来源查生产代码中的受限写入口，只允许登记位置直接调用。产品底层保存只由新建、更新产品函数调用，更新经 `saveUpdatedProduct` 同步成品库存。厂区替换只由新建、更新客户函数调用，更新经 `saveUpdatedCustomer` 核对待送货单。订单状态写回和合计重算只由 `modules/flow/server/rules/order-progress.ts` 调用。订货批次的来源导出钩子只由单据导出登记，采购库存的单据钩子只由 `modules/flow/server/operations-hooks.ts` 登记。单据流转只经库存窗口 `modules/flow/server/documents/stock-window.ts` 用采购库存的服务端' },
  { file: 'tests/checks/module-test-entries.test.ts', blocks: '测试只经入口引模块' },
  { file: 'tests/checks/module-names.test.ts', blocks: '登记用的模块名和模块表一致' },
  { file: 'tests/checks/module-final-map.test.ts', blocks: '终态登记自己对得上：只往下用、没有循环、每张表和每个地址前缀一个主人、每个文件都落进终态的模块' },
  { file: 'tests/checks/module-own-tables.test.ts', blocks: '按终态：SQL 只碰自己模块的表，往下读也不行（基线只许变小）' },
  { file: 'tests/checks/module-table-names.test.ts', blocks: '按终态：删除图参数、映射键、表.列和外键里的表名只由主人定义（基线只许变小）' },
  { file: 'tests/checks/module-own-tables-pragma.test.ts', blocks: '配置库写版本只能插入可证明的 32 位正整数，其它动态 SQL 仍报错' },
  { file: 'tests/checks/module-own-tables-schema-checks.test.ts', blocks: '共用 CHECK 只展开真实定义和固定列名，展开后整句仍检查表归属' },
  { file: 'tests/checks/module-core-clean.test.ts', blocks: '按终态：基础的服务端、共用、schema 和前端里没有别的模块的表名和业务结构（原范围和前端分别记基线，只许变小）' },
  { file: 'tests/checks/module-own-apis.test.ts', blocks: '按终态：页面只请求自己模块的地址（基线只许变小）' },
  { file: 'tests/checks/module-exports.test.ts', blocks: '出口表：每个模块对外导出哪些名字、各被谁用，生成 `docs/生成/出口表.md`；没人用的报错、出口个数只许变小（基线）' },
  { file: 'tests/checks/module-sockets.test.ts', blocks: '模块之间只经插座沟通：业务模块和装配从别的模块 `server/`、`schema/`、`web/` 出口只取插座（基线只许变小）；插座文件只写类型、只引许可的目标，一个文件一个插座，分了层的模块放最下一层；类型名、文件名照值名起，同一个模块不同层的插座值不同名，出口不转出插座值的类型；每个插座值有 `modules/<模块>/tests/sockets/` 验收测试，只经出口引本模块，插座的每个成员都测到' },
  { file: 'tests/checks/module-sockets-names.test.ts', blocks: '前端插座值的名字看得出给谁用（`<提供方>WebFor<使用方>`、几家共用的 `Parts`、`CatalogReads`，按需加载入口的 `PagesFor`），插槽形状文件只在本模块 `web/sockets/<模块>-slots.ts`' },
  { file: 'tests/checks/module-sockets-wide.test.ts', blocks: '插座不露出整个服务：插座文件里没有 `InstanceType`、整个模块、共用层的类，插座值标注时填的类型参数不落到实现里的类、实现里的值、整个模块（给装配的不查）' },
  { file: 'tests/checks/module-sockets-wide-bypass.test.ts', blocks: '插座露出整个服务的绕法：typeof 局部插座值、换名转出给装配的、共用层的值和函数落到类、类型参数作用范围以外的同名都报；业务模块 `shared/` 里不写类；给装配的插座值（`…ForApp`）业务模块源码不引' },
  { file: 'tests/checks/module-socket-windows.test.ts', blocks: '插座值收口：别家插座值（服务端、前端各算）只许在登记的窗口或例外文件里引（`tests/checks/module-socket-windows.ts` 的 `socketWindows`），别的文件从窗口取；只认 import { 名字 } 和按需加载入口，每处引用对放行名单：窗口只许六种写法、交出收窄的值（Pick 字面量键、类型字面量）且交出的成员本模块同侧有人用，例外只许直接调登记的成员链；从窗口拿的带成员路径的值不许整个传；登记的窗口和例外会过期' },
  { file: 'tests/checks/module-shared-sides.test.ts', blocks: '共用层放什么：各模块 `shared/` 出口里只有服务端或只有前端用的名字（算上经共用层转用的），基础三个出口里基础以外只有一家在用的名字和合成件成员（合成件一律按成员算；全站标准按成员登记在 `coreStandards`）、业务模块里认不出的基础名字写法（转出、换名或存进别处再转、合成件整个用和下标取，放行名单见 `tests/checks/module-core-forms.ts` 开头；认不出的不算用量），都带基线只许变小' },
  { file: 'tests/checks/module-registries.test.ts', blocks: '下层留的登记口子全部登记在清单、定义和写法核对清楚、没人用或过期报错，自动生成进 `docs/生成/模块表.md`' },
  { file: 'tests/checks/module-baseline.test.ts', blocks: '基线工具自己：新出现的、修好没改小的都报，更新只改小，已有的基线缺了不重建' },
];

/** 模块表、层表里的一项路径管不管这个文件：目录按前缀，单个文件要全名相同 */
export const covers = (p: string, f: string) => (p.endsWith('/') ? f.startsWith(p) : f === p);
const modulePaths = modules.flatMap((m) => m.paths.map((p) => ({ m, p }))).sort((a, b) => b.p.length - a.p.length);
/** 文件按最长前缀落到的那一项：模块和它登记的路径；不在任何模块的路径下（tests、根目录的配置）是 undefined */
export const matchOf = (f: string): { m: Rule; p: string } | undefined => modulePaths.find(({ p }) => covers(p, f));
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
    file: 'modules/finance/web/related-pages.ts',
    why:
      '订单、送货、到货详情里的财务段：业务页面用，走 pages.ts 会把整套财务页面一起下载；' +
      '在 pages.ts 里给整套页面再套一层 lazy 会让页面变成两层按需加载、入口名不对应实际组件，' +
      '新开一个顶层目录放一个组件又要把财务模块拆到两个目录，都比登记一个入口更绕',
  },
  {
    file: 'modules/sales/web/editor-pages.ts',
    why: '收件箱转订单窗（识别导入）只用订单编辑窗：走 pages.ts 会把订单、客户、产品整套页面一起下载',
  },
];
/** 按需加载的入口：各模块的 pages.ts 和上面登记的 */
export const isLazyEntry = (t: string) => /^modules\/[a-z]+(?:-[a-z]+)*\/web\/pages\.ts$/.test(t) || lazyEntries.some((e) => e.file === t);
/** 模块的对外接口文件，包括数据库装配用的 schema/index.ts 和按需加载的入口 */
export const isEntry = (t: string) =>
  /^(server|shared|src)\/[a-z]+(?:-[a-z]+)*\/(index|pages)\.ts$/.test(t) ||
  /^modules\/[a-z]+(?:-[a-z]+)*\/(?:server|shared|web)\/index\.ts$/.test(t) ||
  /^modules\/(?!core\/)[a-z]+(?:-[a-z]+)*\/schema\/index\.ts$/.test(t) ||

  isLazyEntry(t);

// ---------- 终态：模块、层和归属登记 ----------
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
const businessThree = ['客户产品订单', '采购库存', '单据流转'];

export const finalModules: FinalModule[] = [
  { name: '基础', layer: 0, uses: [], tableNote: '审计、取号、归档标记、升级记录、防重复提交、出错记录',
    pages: '公共件（按钮、表格、请求、插槽、事件）；`/diagnostics`',
    change: '业务名词搬走；地址叫法、取号用的表改由模块登记；前端-基础并进来',
    paths: ['modules/core/server/', 'modules/core/schema/', 'modules/core/shared/', 'modules/core/web/'] },
  { name: '账号', layer: 1, uses: [], tableNote: '账号、会话、登录记录、申请',
    pages: '账号管理；`/auth`', change: '账号管理页、登录动作和会话请求已归回账号',
    paths: ['modules/accounts/server/', 'modules/accounts/schema/', 'modules/accounts/shared/', 'modules/accounts/web/'] },
  { name: 'AI接入', layer: 1, uses: [], tableNote: 'AI 设置、提示词',
    pages: '模型和提示词设置；`/ai/settings`、`/ai/prompt-modules`',
    change: '设置页搬回；提示词清单改由使用方登记',
    paths: ['modules/ai/server/', 'modules/ai/schema/', 'modules/ai/shared/', 'modules/ai/web/'] },
  { name: '系统资料', layer: 1, uses: [], tableNote: '无', pages: '使用说明；`/guide`', change: '不变',
    paths: ['modules/system/server/', 'modules/system/shared/', 'modules/system/web/'] },
  { name: '收件箱', layer: 1, uses: [], tableNote: '收件箱消息、文件、机器人设置',
    pages: '收件箱页、消息接入设置；`/inbox`', change: '新：从识别导入拆出',
    paths: ['modules/inbox/server/', 'modules/inbox/schema/', 'modules/inbox/shared/', 'modules/inbox/web/'] },
  { name: '删除归档', layer: 1, uses: [], tableNote: '无（用基础的归档标记）',
    pages: '归档页、各处删除窗；`/deletions`、`/<档案>/batch`',
    change: '变通用引擎：能不能删、能不能归档、删完重算由表的主人登记',
    paths: ['modules/lifecycle/server/', 'modules/lifecycle/shared/', 'modules/lifecycle/web/'] },
  { name: '客户产品订单', layer: 2, uses: ['删除归档'], tableNote: '客户、厂区、产品、订单、订单明细、唛头',
    pages: '订单、客户、产品页，唛头；`/customers`、`/products`、`/orders`、`/marks`',
    change: '订单服务并进来，保存入口只剩一个；结构从共用-基础搬回',
    paths: ['modules/sales/server/', 'modules/sales/schema/', 'modules/sales/shared/', 'modules/sales/web/'] },
  { name: '采购库存', layer: 3, uses: ['客户产品订单', '删除归档'],
    tableNote: '供应商、采购单、采购明细、库存品、流水、订货单',
    pages: '采购单、供应商页，仓储页的库存；`/suppliers`、`/purchases`、`/warehouse`、`/order-batches`',
    change: '地址、完整视图、保存入口从单据流转搬回',
    paths: ['modules/operations/server/', 'modules/operations/schema/', 'modules/operations/shared/', 'modules/operations/web/'] },
  { name: '单据流转', layer: 4, uses: ['客户产品订单', '采购库存', '删除归档'], tableNote: '单据、单据关联、原件、采购退货',
    pages: '生产管理，仓储页的到货和送货；`/flow`、`/flow/sources/:id/file`', change: '只管单据',
    paths: ['modules/flow/server/', 'modules/flow/schema/', 'modules/flow/shared/', 'modules/flow/web/'] },
  { name: '识别导入', layer: 5, uses: ['AI接入', '收件箱', '客户产品订单', '采购库存', '单据流转'],
    tableNote: '识别工作区、导入记录、识别失败记录',
    pages: 'AI 导入页、到货页的识别；`/ai/imports`、`/flow/sources`', change: '正式导入走客户产品订单的保存入口',
    paths: ['modules/import/server/', 'modules/import/schema/', 'modules/import/shared/', 'modules/import/web/'] },
  { name: '业务总览', layer: 5, uses: [...businessThree, '删除归档'], tableNote: '无',
    pages: '今日页、关联记录、修改历史；`/business`、`/dashboard`', change: '名称、计数问主人，不直接查表',
    paths: ['modules/overview/server/', 'modules/overview/shared/', 'modules/overview/web/'] },
  { name: '单据导出', layer: 5, uses: businessThree, tableNote: '导出记录、订货批次的来源导出、模板设置',
    pages: '导出窗、模板设置；`/documents`', change: '两处重复合掉',
    paths: ['modules/documents/server/', 'modules/documents/schema/', 'modules/documents/shared/', 'modules/documents/web/'] },
  { name: '财务取数', layer: 5, uses: businessThree, tableNote: '无', pages: '无，只给财务',
    change: '已独立：经各主人只读出口拿数，把业务的状态、编码翻成财务叫法',
    paths: ['modules/finance-facts/server/', 'modules/finance-facts/shared/'] },
  { name: '财务', layer: 6, uses: ['财务取数'], tableNote: '`fin_` 开头的表',
    pages: '财务各页；`/finance`', change: '只认财务取数一个门',
    paths: ['modules/finance/server/', 'modules/finance/schema/', 'modules/finance/shared/', 'modules/finance/web/'] },
  { name: '数据管理', layer: 6, uses: [...businessThree, '识别导入', '删除归档', '账号'], tableNote: '无',
    pages: '数据管理、初始化；`/management`', change: '按业务模块只读出口补齐记录名称，数据管理和助手共用',
    paths: ['modules/admin/server/', 'modules/admin/shared/', 'modules/admin/web/'] },
  { name: '助手', layer: 7,
    uses: [...businessThree, '业务总览', '删除归档', '收件箱', '财务', '单据导出', '识别导入', '数据管理', '系统资料', 'AI接入'],
    tableNote: '助手会话、记忆、工具设置', pages: '助手面板；`/assistant`', change: '基本不变',
    paths: ['modules/assistant/server/', 'modules/assistant/schema/', 'modules/assistant/shared/', 'modules/assistant/web/'] },
  { name: '装配', layer: 8, uses: ['*'], tableNote: '无', pages: '导航、登录页、设置总页、插槽装配；`/health`',
    change: '前端-装配并进来', paths: ['server/', 'src/', 'src/mobile/', 'shared/business-pages/', 'shared/business-management/'] },
];

/** 主人：owner 是终态的；now 是现在的主人，和终态不同才写（按现状查的检查取 now ?? owner） */
type Owned = { owner: string; now?: string; note?: string };
const ownerAt = (o: Owned, when: 'final' | 'now') => (when === 'now' ? (o.now ?? o.owner) : o.owner);

/** 表的主人（tables 空格分开）；整个前缀归一家的写在 tablePrefixOwners */
export const tableOwners: (Owned & { tables: string })[] = [
  { owner: '基础', tables: 'business_audit schema_migrations operation_requests number_sequences' },
  { owner: '基础', tables: 'record_lifecycle permanent_record_deletions' },
  // 出错记录库（单独的 logs/problems.sqlite，modules/core/server/diagnostics/problem-log.ts）
  { owner: '基础', tables: 'recent_problems' },
  { owner: '账号', tables: 'users auth_events auth_sessions account_requests' },
  { owner: '采购库存', tables: 'suppliers purchases purchase_lines stock_items stock_movements' },
  { owner: '采购库存', tables: 'stock_movement_revisions order_batches order_batch_purchases' },
  // flow_ 开头的都归单据流转
  { owner: '单据流转', tables: 'purchase_returns' },
  { owner: '客户产品订单', tables: 'customers customer_sites products orders order_lines product_marks mark_files' },
  { owner: '识别导入', tables: 'import_executions workspaces recognition_failures' },
  { owner: '收件箱', tables: 'inbox_files inbox_items bots' },
  { owner: '单据导出', tables: 'document_exports document_export_order_batches document_template_settings' },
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
  // 页面报错上报进出错记录库（modules/core/server/diagnostics/page-problems.ts）
  { prefix: '/diagnostics', owner: '基础' },
  // 使用手册（modules/system/server/user-manual.ts），“使用说明”页读
  { prefix: '/guide', owner: '系统资料' },
  { prefix: '/business', owner: '业务总览' }, { prefix: '/dashboard', owner: '业务总览' },
  { prefix: '/customers', owner: '客户产品订单' },
  { prefix: '/products', owner: '客户产品订单' },
  { prefix: '/orders', owner: '客户产品订单' },
  // 产品详情里的唛头由客户产品订单挂路由。
  { prefix: '/marks', owner: '客户产品订单' }, { prefix: '/products/:id/marks', owner: '客户产品订单' },
  { prefix: '/suppliers', owner: '采购库存' },
  { prefix: '/purchases', owner: '采购库存' },
  { prefix: '/warehouse', owner: '采购库存' },
  { prefix: '/order-batches', owner: '采购库存' },
  { prefix: '/flow', owner: '单据流转' },
  // 删除（modules/lifecycle/server/deletion-router.ts）和六类档案的批量归档、恢复（modules/lifecycle/server/lifecycle-router.ts）在删除归档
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
  // 健康检查（server/app.ts 内联，启动脚本和 modules/core/shared/account-scope.ts 用）；前端模块都不该请求它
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
  // SQLite 自己的自增计数表：只有升级执行器（modules/core/schema/upgrade.ts）在重建表以后把计数补回去，业务代码只读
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
