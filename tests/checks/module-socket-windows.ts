// 插座值收口的规则、放行名单和登记表（判定在 module-socket-windows-judge.ts，检查在 module-socket-windows.test.ts）。
// 只放行下面名单里认得的写法，别的一律报“认不出”，违规的形状不逐个列。
//
// 管什么：使用方文件（模块的 server/、schema/、web/；插座文件按 module-sockets-files.ts 的 isSocketPath 除外）
// 里的别家插座值：别的业务模块（基础 core 除外）server/、schema/、web/ 出口里小写开头的名字。
// 别家插座值只许出现在登记给它的窗口文件和例外文件里（socketWindows，服务端 server/ schema/、前端 web/ 各登记各的），
// 别的文件一引就报：开窗口（或并进本模块这一侧已有的窗口）、从窗口取，或只调登记口子的登记成例外（可以只有例外、没有窗口）。
//
// 第 1 步 引用写法：refsOf 记下的每处引用，目标是别家插座侧出口、本模块窗口的，只放行这三种：
//   import { 名字 [as 换名] } from（可以 import type、逐个 type）；只为副作用的 import '…'；
//   import('按需加载入口')（字面量，module-map.ts 的 isLazyEntry）。别的（export … from、export *、默认引入、import * as、
//   别的 import()、require()、createRequire 造的 require、类型里 import('…')……）都报“认不出”；加载目标算不出的也报。
//   另外使用方文件里运行时求值（eval、Function，换名、属性、下标都算）和引 node:module 的一律报。
// 第 2 步 本地名的全部引用：所有同名标识符（只除开 x.名 的名、对象键、解构的键、类型成员名、类成员名、JSX 属性名），
//   同名的局部变量、参数也算，宁可报。
// 第 3 步 每处引用对角色的放行名单，对不上就报：
//   窗口文件：每句顶层语句只许是
//     W0 import：只引登记给它的插座值和类型，不引别的值，不引进叫 Pick 的名字；
//     W1 export const 名: 收窄类型 = 插座值;
//     W2 const { a, b: c } = 插座值; 加 export const 名 = { a, c }（只许简写或“键: 解构出的名”）;
//     W3 export const { a, b: c } = 插座值[.成员];
//     W4 export const 名 = (参数) => 插座值.成员[.成员](…);（箭头函数体就是一次调用）
//     W5 type 名 = …;（不带类型参数、不叫 Pick；里面的插座值只能是 typeof）。
//     收窄类型只认：Pick<任意, 字符串字面量或它们的联合>；{ 名: 类型; … }（标识符名、写了类型的属性签名，类型是 Pick、
//     类型字面量、交叉的往里照样认）；它们的交叉。别的（typeof、别名、Omit、映射类型、索引签名、泛型别名……）都报。
//     窗口里插座值的每处引用要被上面某句认领（W1 的初始值、W2/W3 的解构源头、W4 的被调链头），或是 typeof。
//     交出、取用的成员名（收窄类型的键、解构的键、W3 的源头链、W4 的被调链）不许是对象、函数自带的（Object.prototype、
//     Function.prototype 上的 valueOf、bind、call、constructor……），那会把整个值交出去。
//   例外文件：每处引用只许直接调用登记的成员 x.成员(…)（new 不算）；登记成建表引用（interpolate）的例外只许把登记的成员
//     直接插进不带标签的模板字符串 `${x.成员}`，不许调。成员链和登记的一字不差、不套括号；登记的成员都要还在用。
//   窗口的使用方：从窗口引进来的名字只许点成员（值或 typeof）、平解构 const { a } = 名[.成员]；W1/W2 交出的（带成员路径）
//     整个拿去用（传、存、展开、下标……）报，typeof 整个不报也不算用到。窗口交出的每条路径要有同模块同侧的文件用到它、
//     它的前缀或后代，否则报“没人用”。
//   登记过期：窗口、例外文件不在了或已不引，登记的例外成员已不用，都报。
// 靠别的检查兜着的：插座文件只写类型由 module-sockets* 管；import x = require() 由 tsc（TS1202）拦。
import { socketWindowViolationsIn, type Source } from './module-socket-windows-judge.js';

export type SocketWindow = {
  /** 使用方模块目录 */
  module: string;
  /** 别家的插座值 */
  socket: string;
  /** 唯一引它的窗口文件（服务端的管 server/、schema/，前端的管 web/）；只有例外、没有窗口的不写 */
  window?: string;
  /**
   * 另外许直接引的文件：只许直接调用 members 里的成员（可以写成员链 prompts.register），写明为什么；
   * interpolate：建表引用，成员只许直接插进不带标签的模板字符串（外键表名），不许调
   */
  also?: { file: string; members: string[]; why: string; interpolate?: true }[];
};

const registryCall = '登记口子要直接调（module-registries 按调用找登记方）';
const schemaRefs = '外键表名直接插进建表语句（module-table-names 只认表主人结构出口的静态属性）';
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
  ...[
    'flowForAssistant', 'importForAssistant', 'inboxForAssistant', 'operationsForAssistant', 'overviewForAssistant', 'salesForAssistant',
    'financeForAssistant', 'systemForAssistant', 'documentsForAssistant',
  ].map((socket) => ({ module: 'modules/assistant', socket, window: 'modules/assistant/server/modules-window.ts' })),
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
  { module: 'modules/admin', socket: 'salesForAdmin', window: 'modules/admin/server/sales-window.ts' },
  { module: 'modules/admin', socket: 'operationsForAdmin', window: 'modules/admin/server/operations-window.ts' },
  { module: 'modules/finance-facts', socket: 'salesForFinanceFacts', window: 'modules/finance-facts/server/sales-window.ts' },
  { module: 'modules/flow', socket: 'lifecycleForFlow', window: 'modules/flow/server/rules/lifecycle-window.ts' },
  {
    module: 'modules/operations', socket: 'salesRegistry', window: 'modules/operations/server/ledger/sales-registry-window.ts',
    also: [{ file: 'modules/operations/server/sales-hooks.ts', members: ['registerOperations'], why: registryCall }],
  },
  { module: 'modules/overview', socket: 'lifecycleForOverview', window: 'modules/overview/server/lifecycle-window.ts' },
  { module: 'modules/sales', socket: 'lifecycleForSales', window: 'modules/sales/server/lifecycle-window.ts' },
  // 只有例外、没有窗口：这几个文件只调登记口子（或升级时调一次的步骤）
  {
    module: 'modules/flow', socket: 'lifecycleRegistry',
    also: [{ file: 'modules/flow/server/deletion.ts', members: ['registerImpactDisplay', 'registerArchiveBlocker'], why: registryCall }],
  },
  {
    module: 'modules/operations', socket: 'lifecycleRegistry',
    also: [
      { file: 'modules/operations/server/deletion.ts', members: ['registerImpactDisplay', 'registerReader', 'registerArchiveBlocker'], why: registryCall },
      { file: 'modules/operations/server/ledger/deletion-inventory.ts', members: ['registerInventoryDeletion'], why: registryCall },
    ],
  },
  {
    module: 'modules/sales', socket: 'lifecycleRegistry',
    also: [{ file: 'modules/sales/server/deletion.ts', members: ['registerReader', 'registerArchiveBlocker'], why: registryCall }],
  },
  {
    module: 'modules/flow', socket: 'salesSchemaForFlow',
    also: [{ file: 'modules/flow/schema/upgrade-sites.ts', members: ['addCustomerSites'], why: '业务库升级时调一次客户产品订单的补厂区步骤' }],
  },
  {
    module: 'modules/documents', socket: 'orderBatchSchema',
    also: [{ file: 'modules/documents/schema/tables.ts', members: ['exportLinksV27', 'removeExportColumnV27'], why: '第 27 版升级时调一次采购库存的搬导出关联步骤' }],
  },
  // 建表引用：外键的表名要从表主人的结构出口直接取（module-table-names 不认转填），建表文件直接插进模板字符串
  {
    module: 'modules/documents', socket: 'operationsSchemaReferences',
    also: [{ file: 'modules/documents/schema/tables.ts', members: ['batch'], why: schemaRefs, interpolate: true }],
  },
  {
    module: 'modules/flow', socket: 'salesSchemaReferences',
    also: [{ file: 'modules/flow/schema/refs.ts', members: ['site', 'customer', 'product', 'order', 'orderLine'], why: schemaRefs, interpolate: true }],
  },
  {
    module: 'modules/flow', socket: 'operationsSchemaReferences',
    also: [
      { file: 'modules/flow/schema/refs.ts', members: ['supplier', 'purchase', 'purchaseLine', 'stock'], why: schemaRefs, interpolate: true },
      { file: 'modules/flow/schema/tables.ts', members: ['batch', 'supplier'], why: schemaRefs, interpolate: true },
    ],
  },
  {
    module: 'modules/import', socket: 'salesSchemaReferences',
    also: [{ file: 'modules/import/schema/tables.ts', members: ['order'], why: schemaRefs, interpolate: true }],
  },
  {
    module: 'modules/operations', socket: 'salesSchemaReferences',
    also: [{ file: 'modules/operations/schema/tables.ts', members: ['product', 'order'], why: schemaRefs, interpolate: true }],
  },
  // 前端
  { module: 'modules/overview', socket: 'salesWebForOverview', window: 'modules/overview/web/sales-window.ts' },
  { module: 'modules/overview', socket: 'operationsParts', window: 'modules/overview/web/operations-window.ts' },
  { module: 'modules/overview', socket: 'flowWebForOverview', window: 'modules/overview/web/flow-window.ts' },
  { module: 'modules/assistant', socket: 'documentsWebForAssistant', window: 'modules/assistant/web/documents-window.ts' },
  { module: 'modules/operations', socket: 'salesParts', window: 'modules/operations/web/sales-window.ts' },
  { module: 'modules/admin', socket: 'flowWebForAdmin', window: 'modules/admin/web/flow-window.ts' },
  { module: 'modules/flow', socket: 'salesCatalogReads', window: 'modules/flow/web/sales-window.ts' },
  { module: 'modules/import', socket: 'salesParts', window: 'modules/import/web/sales-window.ts' },
  { module: 'modules/admin', socket: 'flowParts', window: 'modules/admin/web/flow-window.ts' },
  { module: 'modules/admin', socket: 'operationsParts', window: 'modules/admin/web/operations-window.ts' },
  { module: 'modules/assistant', socket: 'lifecycleParts', window: 'modules/assistant/web/lifecycle-window.ts' },
  { module: 'modules/documents', socket: 'operationsOrderBatches', window: 'modules/documents/web/operations-window.ts' },
  { module: 'modules/documents', socket: 'operationsParts', window: 'modules/documents/web/operations-window.ts' },
  ...['operationsOrderBatches', 'operationsParts', 'operationsCatalogReads']
    .map((socket) => ({ module: 'modules/flow', socket, window: 'modules/flow/web/operations-window.ts' })),
  { module: 'modules/flow', socket: 'lifecycleParts', window: 'modules/flow/web/lifecycle-window.ts' },
  { module: 'modules/flow', socket: 'salesParts', window: 'modules/flow/web/sales-window.ts' },
  { module: 'modules/import', socket: 'flowWebForImport', window: 'modules/import/web/flow-window.ts' },
  { module: 'modules/import', socket: 'flowParts', window: 'modules/import/web/flow-window.ts' },
  { module: 'modules/import', socket: 'operationsCatalogReads', window: 'modules/import/web/operations-window.ts' },
  { module: 'modules/import', socket: 'operationsOrderBatches', window: 'modules/import/web/operations-window.ts' },
  { module: 'modules/import', socket: 'salesCatalogReads', window: 'modules/import/web/sales-window.ts' },
  { module: 'modules/operations', socket: 'salesCatalogReads', window: 'modules/operations/web/sales-window.ts' },
  { module: 'modules/operations', socket: 'lifecycleParts', window: 'modules/operations/web/lifecycle-window.ts' },
  { module: 'modules/sales', socket: 'lifecycleParts', window: 'modules/sales/web/lifecycle-window.ts' },
];

/** 一组文件（路径、内容）里插座值没收口的地方 */
export const socketWindowViolations = (sources: Source[], windows: readonly SocketWindow[] = socketWindows) => socketWindowViolationsIn(sources, windows);
