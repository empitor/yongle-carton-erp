/**
 * 插座 salesReads：客户产品订单几家共用的只读窗口（数据管理、财务取数、单据流转、识别导入、采购库存、业务总览）：
 * 按业务库读客户、产品、订单，补送货和备料进度，按客户、产品圈订单，客户名、订单号、产品归谁，删除计算里的编号，整张单的进度；
 * 还有财务取数要的订单表头和客户选项、采购库存要的客户的产品和档案版本号。都不改数据。
 * 实现（server/read-lookups.ts，经 server/index.ts 出去）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { DeletionGraph, Store } from '../../../core/server/index.js';
import type { Customer, Order, Product, TrackedOrder } from '../../shared/index.js';

/** 删除计算里这张表要删的行的编号 */
type DeletedIds = ReturnType<DeletionGraph['ids']>;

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
  /** 这家客户的、有这几个产品的订单编号（两样都不给是全部订单） */
  orderIdsFor: (store: Store, selection: { customerId?: number; productIds?: readonly number[] }) => number[];
  /** 按订单编号批量查单号（历史和归档的也查） */
  orderNumbers: (store: Store, ids: readonly number[]) => Map<number, string>;
  /** 按产品编号批量查所属客户（没定客户的是 null） */
  productOwners: (store: Store, ids: readonly number[]) => Map<number, number | null>;
  /** 这家客户的产品编号（含归档） */
  productIdsForCustomer: (store: Store, customerId: number) => number[];
  /** 全部客户或产品的编号、版本、名字和归没归档（1 是归档），按编号排 */
  namedVersions: (store: Store, table: 'customers' | 'products') => { id: number; version: number; name: string; archived: number }[];
  /** 全部订单的编号、版本、单号和归没归档（1 是归档），按编号排 */
  numberedVersions: (store: Store) => { id: number; version: number; number: string; archived: number }[];
  /** 删除计算里要删的客户、订单、订单明细、产品的编号 */
  deletionIds: (graph: Pick<DeletionGraph, 'ids'>) => { customers: DeletedIds; orders: DeletedIds; lines: DeletedIds; products: DeletedIds };
  /** 按每行的状态汇总整张单的进度：全是 complete 是 complete，有不是 empty 的是 partial，否则 empty；带完成行数和总行数 */
  fulfillmentSummary: <S extends string>(
    states: readonly NoInfer<S>[], complete: S, partial: S, empty: S,
  ) => { progress: S; completedLines: number; totalLines: number };
};
