/**
 * 形状（不是插座）：几家插座都有的读法，实现各一份，形状只写这里：
 * 客户、产品、订单的读法（salesForAdmin、salesForFlow、salesForImport、salesForOperations、salesForOverview），
 * 补送货和备料进度（salesForAdmin、salesForOverview），客户名（salesForAdmin、salesForFinanceFacts、salesForFlow、salesForOperations），
 * 订单的客户（salesForAdmin、salesForFinanceFacts），按客户、产品圈订单（salesForOperations、salesForOverview），
 * 订单号（salesForImport、salesForOperations），产品归谁（salesForAdmin、salesForOperations），
 * 删除计算里的编号、整张单的进度（salesForFlow、salesForOperations）。都不改数据。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { DeletionGraph, Store } from '../../../core/server/index.js';
import type { Customer, Order, Product, TrackedOrder } from '../../shared/index.js';

/** 删除计算里这张表要删的行的编号 */
type DeletedIds = ReturnType<DeletionGraph['ids']>;

/**
 * 按业务库读客户、产品、订单（和客户产品订单页面同一份读法）。includeArchived 不给是不含归档的；ids 给了只读这几个。
 * 列表新建的排前面；orderLabels 是按编号批量查订单号和客户名（客户现名没有时用订单上存的名字，归档的也查）
 */
export type SalesRecords = (store: Store) => {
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
export type TrackOrders = (store: Store, orders: readonly Order[]) => TrackedOrder[];
/** 按客户编号批量查客户现名（归档的也查），键照给的；没有的不在里面 */
export type CustomerNames = <K extends number | string>(db: DatabaseSync, ids: readonly K[]) => Map<K, string>;
/** 按订单编号批量查客户编号 */
export type OrderCustomers = (db: DatabaseSync, ids: readonly number[]) => Map<number, number | null>;
/** 这家客户的、有这几个产品的订单编号（两样都不给是全部订单） */
export type OrderIdsFor = (store: Store, selection: { customerId?: number; productIds?: readonly number[] }) => number[];
/** 按订单编号批量查单号（历史和归档的也查） */
export type OrderNumbers = (store: Store, ids: readonly number[]) => Map<number, string>;
/** 按产品编号批量查所属客户（没定客户的是 null） */
export type ProductOwners = (store: Store, ids: readonly number[]) => Map<number, number | null>;
/** 删除计算里要删的客户、订单、订单明细、产品的编号 */
export type DeletionIds = (graph: Pick<DeletionGraph, 'ids'>) => { customers: DeletedIds; orders: DeletedIds; lines: DeletedIds; products: DeletedIds };
/** 按每行的状态汇总整张单的进度：全是 complete 是 complete，有不是 empty 的是 partial，否则 empty；带完成行数和总行数 */
export type FulfillmentSummary = <S extends string>(
  states: readonly NoInfer<S>[], complete: S, partial: S, empty: S,
) => { progress: S; completedLines: number; totalLines: number };
