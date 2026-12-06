/**
 * 插座 salesRegistry：客户产品订单留给单据流转、采购库存的登记口子（各自加载时登记一次），和按厂区查所属客户。
 * 订单改动连带的单据、送货和备料进度、成品库存跟着产品走，都由登记的这两组钩子做。
 * 实现（server/registry.ts，经 server/index.ts 出去）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Actor, Store } from '../../../core/server/index.js';
import type { lifecycleForSales } from '../../../lifecycle/server/index.js';
import type { Customer, Order, OrderInput, Product, TrackedOrder } from '../../shared/index.js';

/** 改订单前拍过快照的凭证（删除归档 lifecycleForSales.takeSnapshot 交出的） */
type TakenSnapshot = ReturnType<(typeof lifecycleForSales)['takeSnapshot']>;

/** 改订单前单据流转给的核对：订单要改成 next，不许改的直接报错 */
export type OrderEditCheck = (next: Pick<OrderInput, 'customerId' | 'status' | 'lines'>) => void;
/** 订单的备料进度（有采购、订料的订单才有） */
export type MaterialProgress = Exclude<TrackedOrder['materialProgress'], 'none'>;

/**
 * 本机管理员改订单的连带方案（单据流转改之前算好）：touchesDocuments 是会不会删掉或改动送货单、生产任务；
 * 会的话改之前拍整库快照，再在保存点里 apply 照方案先动送货单（整张删的复用这份快照）
 */
export type OrderEditPlan = { touchesDocuments: boolean; apply(actor: Actor, snapshot: TakenSnapshot): void };

/** 单据流转登记的：改订单前后的核对和连带、已送数量、厂区改动跟着改送货单 */
export type FlowSalesHooks = {
  /** 改订单前的核对（mode 是平常改还是本机管理员维护）；不用核对是 undefined */
  orderEditGuard(store: Store, before: Order, mode: 'normal' | 'maintenance'): OrderEditCheck | undefined;
  /** 本机管理员改订单前算连带方案 */
  planOrderEdit(store: Store, before: Order, next: Pick<OrderInput, 'customerId' | 'lines'>): OrderEditPlan;
  /** 本机管理员改完订单，在同一保存点里做完单据连带 */
  finishOrderEdit(store: Store, before: TrackedOrder, after: Order, actor: Actor): void;
  /** 订单保存后按需重算这张订单的进度；重算了回 true */
  refreshSavedOrder(store: Store, orderId: number): boolean;
  /** 还挂着这几个要删的厂区的待送货单单号 */
  pendingDeliveryNumbers(store: Store, removedSiteIds: readonly number[]): readonly string[];
  /** 删掉的厂区从历史送货单上摘掉 */
  clearHistoricalDeliverySites(store: Store, siteIds: readonly number[]): void;
  /** 客户档案改了（含厂区），待送货单跟着改 */
  followCustomerEdits(store: Store, change: { before: Customer; customer: Customer }, actor?: Actor): void;
  /** 这几行订单明细已送的数量（按明细编号） */
  shippedByLine(store: Store, ids: readonly number[]): ReadonlyMap<number, number>;
};

/** 采购库存登记的：产品改了成品库存跟着改，订单的备料进度 */
export type OperationsSalesHooks = {
  /** 产品改了（名称、规格、所属客户等），关联的成品库存跟着改 */
  syncFinishedStock(store: Store, previous: Product, product: Product, actor?: Actor): void;
  /** 这几张订单的备料进度（没有采购、订料的不在里面） */
  materialByOrder(store: Store, ids: readonly number[]): ReadonlyMap<number, MaterialProgress>;
};

export type SalesRegistry = {
  /** 按厂区编号批量查所属客户（含已归档客户的厂区）；没有这个厂区的不在里面 */
  siteOwners: (db: DatabaseSync, ids: readonly number[]) => Map<number, number | null>;
  /** 单据流转登记钩子；只许登记一次 */
  registerFlow: (hooks: FlowSalesHooks) => void;
  /** 采购库存登记钩子；只许登记一次 */
  registerOperations: (hooks: OperationsSalesHooks) => void;
};
