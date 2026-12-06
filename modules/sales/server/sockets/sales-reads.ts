/**
 * 插座 salesReads：客户产品订单几家共用的只读窗口（数据管理、财务取数、单据流转、识别导入、采购库存、业务总览）：
 * 按业务库读客户、产品、订单，补送货和备料进度，和按各种条件圈订单、档案的编号、名字、版本。都不改数据。
 * 实现（server/read-lookups.ts，经 server/index.ts 出去）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import type { z } from 'zod';
import type { DeletionGraph, Store } from '../../../core/server/index.js';
import type { Customer, Order, Product, TrackedOrder, orderQuerySchema } from '../../shared/index.js';
import type { shippingProgresses } from '../../shared/fulfillment.js';

/** 一行明细的发货进度（说法在共用层 shippingProgresses，两端都用） */
export type ShippingProgress = (typeof shippingProgresses)[number];
/** 订单列表的筛选（地址里的那套，校验过的） */
type OrderQuery = z.output<typeof orderQuerySchema>;
/** 有版本号的档案表 */
type VersionedTable = 'customers' | 'orders' | 'products';
/** 删除计算里这张表要删的行的编号 */
type DeletedIds = ReturnType<DeletionGraph['ids']>;
/** 引用快照：哪张表、编号、版本（没有这条是 undefined）、归没归档 */
type ReferenceSnapshot = (store: Store, id: number) => readonly [VersionedTable, number, number | undefined, boolean];

export type SalesReads = {
  /**
   * 按业务库读客户、产品、订单（和客户产品订单页面同一份读法）。includeArchived 不给是不含归档的；ids 给了只读这几个。
   * 列表新建的排前面；orderLabels 是按编号批量查订单号和客户名（客户现名没有时用订单上存的名字，归档的也查）
   */
  records: (store: Store) => {
    customers: (includeArchived?: boolean, ids?: readonly number[]) => Customer[];
    products: (includeArchived?: boolean, ids?: readonly number[]) => Product[];
    customer: (id: number, includeArchived?: boolean) => Customer | undefined;
    product: (id: number, includeArchived?: boolean) => Product | undefined;
    orders: (includeArchived?: boolean) => Order[];
    ordersByIds: (ids: readonly number[], includeArchived?: boolean) => Order[];
    order: (id: number, includeArchived?: boolean) => Order | undefined;
    orderLabels: (ids: readonly number[]) => Map<number, { id: number; number: string; customerName: string }>;
  };
  /** 这几张订单补上送货、备料进度（和订单列表同一份），顺序照给的 */
  trackOrders: (store: Store, orders: readonly Order[]) => TrackedOrder[];
  /** 下单日期在 from 到 to 之间、算数的订单表头（待确认、已取消的不算），按编号排 */
  ordersBetween: (
    db: DatabaseSync,
    from: string,
    to: string,
  ) => { id: number; number: string; order_date: string; customer_name: string; total_cents: number; status: string }[];
  /** 按客户编号批量查客户现名（归档的也查），键照给的；没有的不在里面 */
  customerNames: <K extends number | string>(db: DatabaseSync, ids: readonly K[]) => Map<K, string>;
  /** 没归档的客户（编号和名字），新建的排前面 */
  customerOptions: (db: DatabaseSync) => { id: number; name: string }[];
  /** 按订单编号批量查客户编号 */
  orderCustomers: (db: DatabaseSync, ids: readonly number[]) => Map<number, number | null>;
  /** 带进度的订单按订单列表的筛选过一遍（范围、客户、产品、状态、日期），和订单列表同一份判断 */
  filterOrders: <T extends TrackedOrder>(f: OrderQuery, rows: T[]) => T[];
  /** 按订单列表的筛选读这段时间的订单（带进度，归档的也读，只是起始日前的归档订单不算），和归档订单的编号 */
  periodOrders: (store: Store, f: OrderQuery) => { rows: TrackedOrder[]; archivedIds: ReadonlySet<number> };
  /** 没归档的订单里待处理（还能送的）、其中逾期的、算历史的张数（date 是今天） */
  openOrderCounts: (store: Store, date: string, archivedIds: ReadonlySet<number>) => { pending: number; overdue: number; history: number };
  /** 今日页要读的订单编号：没归档、还能送的，和 from 起下单的（归档的也算） */
  todayOrderIds: (store: Store, from: string) => number[];
  /** 这家客户的、有这几个产品的订单编号（两样都不给是全部订单） */
  orderIdsFor: (store: Store, selection: { customerId?: number; productIds?: readonly number[] }) => number[];
  /**
   * 可能重复的订单（含归档）：同一客户（已有的按编号，新客户按名字比）下，客户订单号相同，或下单日期和交期都相同；
   * 按订单列表的顺序
   */
  duplicateOrderCandidates: (
    store: Store,
    customer: { mode: 'existing'; id: number } | { mode: 'new'; name: string },
    keys: { externalPurchaseOrder?: string | null; orderDate?: string | null; deliveryDate?: string | null },
  ) => Order[];
  /** 客户订单号是这个的订单（不含归档） */
  ordersWithPurchaseOrder: (store: Store, number: string) => Order[];
  /** 订单上存的客户名按名字比是这个的那些客户编号（历史订单里出现过的） */
  historyCustomerIds: (store: Store, name: string) => number[];
  /** 改客户交给保存入口的内容：补丁里没写收货厂区的，不带厂区（保存时原样保留），写了的照写 */
  customerPatchInput: <T extends Record<string, unknown>>(merged: T, patch: object) => Omit<T, 'sites'> & { sites?: T['sites'] };
  /** 按订单编号批量查单号（历史和归档的也查） */
  orderNumbers: (store: Store, ids: readonly number[]) => Map<number, string>;
  /** 订单上存的客户名或供应方里有这段文字的订单编号（不分大小写，含归档） */
  orderIdsByStoredNames: (db: DatabaseSync, text: string) => number[];
  /** 按产品编号批量查所属客户（没定客户的是 null） */
  productOwners: (store: Store, ids: readonly number[]) => Map<number, number | null>;
  /** 这家客户的产品编号（含归档） */
  productIdsForCustomer: (store: Store, customerId: number) => number[];
  /** 这几个产品里下过单的 */
  orderedProductIds: (store: Store, productIds: readonly number[]) => Set<number>;
  /** 按编号读订单明细（订单、产品、数量） */
  orderLinesByIds: (store: Store, ids: readonly number[]) => { id: number; order_id: number; product_id: number; quantity: number }[];
  /** 这几条客户、订单或产品的版本号，按编号排 */
  versionsFor: (store: Store, table: VersionedTable, ids: readonly number[]) => { id: number; version: number }[];
  /** 全部客户或产品的编号、版本、名字和归没归档（1 是归档），按编号排 */
  namedVersions: (store: Store, table: 'customers' | 'products') => { id: number; version: number; name: string; archived: number }[];
  /** 全部订单的编号、版本、单号和归没归档（1 是归档），按编号排 */
  numberedVersions: (store: Store) => { id: number; version: number; number: string; archived: number }[];
  /** 客户、产品、订单的引用快照（单据核对时比对引用的档案有没有变） */
  referenceSnapshots: { customer: ReferenceSnapshot; product: ReferenceSnapshot; order: ReferenceSnapshot };
  /** 删除计算里要删的客户、订单、订单明细、产品的编号 */
  deletionIds: (graph: Pick<DeletionGraph, 'ids'>) => { customers: DeletedIds; orders: DeletedIds; lines: DeletedIds; products: DeletedIds };
  /** 删除计算里要删的收货厂区的编号 */
  deletedSiteIds: (graph: Pick<DeletionGraph, 'ids'>) => DeletedIds;
  /** 删除计算里这张订单的单号（不在里面是 undefined） */
  orderNumberForDeletion: (graph: Pick<DeletionGraph, 'byId'>, id: SQLOutputValue) => SQLOutputValue | undefined;
  /** 一行订单明细的送货进度：quantity 是订购数，shipped 是已送的千分整数；按千分整数算剩余，不用小数相减 */
  lineShippingProgress: (
    quantity: number, shipped: number,
  ) => { shippedQuantity: number; remainingQuantity: number; shippingStatus: ShippingProgress };
  /** 按每行的状态汇总整张单的进度：全是 complete 是 complete，有不是 empty 的是 partial，否则 empty；带完成行数和总行数 */
  fulfillmentSummary: <S extends string>(
    states: readonly NoInfer<S>[], complete: S, partial: S, empty: S,
  ) => { progress: S; completedLines: number; totalLines: number };
};
