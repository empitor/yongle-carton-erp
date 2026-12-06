/**
 * 插座 operationsForAssistant：采购库存交给助手的。助手拿 tools 拼工具目录，cards 写确认卡片上采购库存的记录；
 * 找流水的范围和系统体检（读不出来的记录、负库存）用另外几样；版本号那两样给数据管理补记录名称用。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { Store, toolKit } from '../../../core/server/index.js';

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
  /**
   * 确认卡片上的采购单（purchases）、库存品（stock_items，库存从多少变成多少也由它写）、供应商（suppliers）、
   * 订货单（order_batch）。采购单排在库存品前面
   */
  cards: readonly toolKit.RecordCardKind<OperationsToolContext>[];
  /** 一条流水的库存品和日期（修改历史按它圈范围）；没有是 undefined */
  movementScope: (store: Store, id: string) => { itemId: number; start: string; end: string } | undefined;
  /** 客户、供应商、产品、库存品的版本号和名称（含归档的），按编号排 */
  namedVersions: (store: Store, table: 'customers' | 'suppliers' | 'products' | 'stock_items') => (Version & { name: string })[];
  /** 订单、采购单的版本号和单号（含归档的），按编号排 */
  numberedVersions: (store: Store, table: 'orders' | 'purchases') => (Version & { number: string })[];
  /** 内容读不出来的采购明细、库存品、订货单的到货安排，各一句说是哪条 */
  unreadableRecords: (store: Store) => string[];
  /** 库存为负的库存品（体检用）：名称、单位、余额（千分之一的单位），最多 limit 个 */
  negativeStock: (store: Store, limit: number) => { name: string; unit: string; units: number }[];
};
