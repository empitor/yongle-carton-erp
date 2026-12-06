/**
 * 插座 operationsForAssistant：采购库存交给助手的。助手拿 tools 拼工具目录；确认卡片的数据版本、读订货单、
 * 找流水的范围和系统体检（读不出来的记录、负库存）用另外几样（数据管理补记录名称也用版本号那两样）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { Store, toolKit } from '../../../core/server/index.js';
import type { stockKind } from '../../shared/index.js';

/** 采购库存的工具不要用工具的一方给的服务：业务库和外壳就够，服务按库现建 */
export type OperationsToolContext = toolKit.ToolContext;

/** 版本号的共同几列：编号、版本、归档了是 1 */
type Version = { id: number; version: number; archived: number };

export type OperationsForAssistant = {
  /**
   * 6 条：订货单的 5 条（order_batch.draft、list、get、schedule、receive：合并预览、待到货、到货进度、改到货安排、登记到货），
   * 盘点和手工出入库（inventory.propose_movement）
   */
  tools: readonly toolKit.ToolDefinition<OperationsToolContext>[];
  /** 订货单按给模型看的样子读（行号、数量文本），每行另带行键，卡片按它比前后；没有了按 404 报 */
  orderBatchRow: (store: Store, id: number) => Record<string, unknown>;
  /** 一条流水的库存品和日期（修改历史按它圈范围）；没有是 undefined */
  movementScope: (store: Store, id: string) => { itemId: number; start: string; end: string } | undefined;
  /** 客户、供应商、产品、库存品的版本号和名称（含归档的），按编号排 */
  namedVersions: (store: Store, table: 'customers' | 'suppliers' | 'products' | 'stock_items') => (Version & { name: string })[];
  /** 订单、采购单的版本号和单号（含归档的），按编号排 */
  numberedVersions: (store: Store, table: 'orders' | 'purchases') => (Version & { number: string })[];
  /** 库存品的版本号、名称和结余（千分之一的单位）；不给种类就是全部 */
  stockVersions: (store: Store, kind?: (typeof stockKind.values)[number]) => (Version & { name: string; balance: number })[];
  /** 内容读不出来的采购明细、库存品、订货单的到货安排，各一句说是哪条 */
  unreadableRecords: (store: Store) => string[];
  /** 库存为负的库存品（体检用）：名称、单位、余额（千分之一的单位），最多 limit 个 */
  negativeStock: (store: Store, limit: number) => { name: string; unit: string; units: number }[];
};
