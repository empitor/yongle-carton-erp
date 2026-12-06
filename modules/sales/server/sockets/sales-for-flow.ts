/**
 * 插座 salesForFlow：客户产品订单交给单据流转服务端的。读的几样给单据流转交给助手的送货、生产试算和登记完工的卡片版本戳用；
 * 订单状态写回和合计重算只给订单进度（modules/flow/server/rules/order-progress.ts）按有效单据调用，
 * 别处调由窄引用守卫拦（tests/checks/module-narrow-refs.test.ts）。
 * 单据核对、更正、删除要的订单明细、版本号和引用快照、删掉的收货厂区，送货日报的一行发货进度；
 * 读客户、产品、订单，客户名，删除计算里要删的编号，整张单的进度（几家都有的读法，形状在 shared-reads.ts）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { DeletionGraph, Store } from '../../../core/server/index.js';
import type { Customer, Product, TrackedOrder } from '../../shared/index.js';
import type { shippingProgresses } from '../../shared/fulfillment.js';
import type { CustomerNames, DeletionIds, FulfillmentSummary, SalesRecords } from './shared-reads.js';

/** 一行明细的发货进度（说法在共用层 shippingProgresses，两端都用） */
export type ShippingProgress = (typeof shippingProgresses)[number];
/** 有版本号的档案表 */
type VersionedTable = 'customers' | 'orders' | 'products';
/** 引用快照：哪张表、编号、版本（没有这条是 undefined）、归没归档 */
type ReferenceSnapshot = (store: Store, id: number) => readonly [VersionedTable, number, number | undefined, boolean];

export type SalesForFlow = {
  records: SalesRecords;
  customerNames: CustomerNames;
  deletionIds: DeletionIds;
  fulfillmentSummary: FulfillmentSummary;
  /** 按编号读订单明细（订单、产品、数量） */
  orderLinesByIds: (store: Store, ids: readonly number[]) => { id: number; order_id: number; product_id: number; quantity: number }[];
  /** 这几条客户、订单或产品的版本号，按编号排 */
  versionsFor: (store: Store, table: VersionedTable, ids: readonly number[]) => { id: number; version: number }[];
  /** 客户、产品、订单的引用快照（单据核对时比对引用的档案有没有变） */
  referenceSnapshots: { customer: ReferenceSnapshot; product: ReferenceSnapshot; order: ReferenceSnapshot };
  /** 删除计算里要删的收货厂区的编号 */
  deletedSiteIds: (graph: Pick<DeletionGraph, 'ids'>) => ReturnType<DeletionGraph['ids']>;
  /** 一行订单明细的送货进度：quantity 是订购数，shipped 是已送的千分整数；按千分整数算剩余，不用小数相减 */
  lineShippingProgress: (
    quantity: number, shipped: number,
  ) => { shippedQuantity: number; remainingQuantity: number; shippingStatus: ShippingProgress };
  /** 全部没归档的产品 */
  products: (store: Store) => Product[];
  /** 按编号读客户（归档的也读） */
  customers: (store: Store, ids: readonly number[]) => Customer[];
  /** 按编号读订单并补上送货、订料进度（和订单列表同一份） */
  trackedOrders: (store: Store, ids: readonly number[]) => TrackedOrder[];
  /** 写回由单据派生的订单状态（已确认、生产中、待发货、已发货；单据撤掉后退回已确认），版本加一；不查别的 */
  setDerivedOrderStatus: (store: Store, id: number, status: string) => void;
  /** 按明细重算订单合计，只改对不上的（删了记录以后） */
  recomputeOrderTotals: (store: Store) => void;
  /**
   * 送货单抄订单（或订单明细）这一层的税费，没有的项不写：税率是规范税率的写法，空着只抄认不出的税率原话；
   * 含税口径是规范口径，空着、原话里有“口径：…”的连“口径：”一起抄
   */
  orderTaxSnapshot: (
    tax: { taxRate?: number | null; taxMode?: string | null; taxText?: string | null },
  ) => { taxRate: string | undefined; taxMode: string | undefined };
};
