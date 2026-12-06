/**
 * 插座 salesForFlow：客户产品订单交给单据流转服务端的。读的几样给单据流转交给助手的送货、生产试算和登记完工的卡片版本戳用；
 * 订单状态写回和合计重算只给订单进度（modules/flow/server/rules/order-progress.ts）按有效单据调用，
 * 别处调由窄引用守卫拦（tests/checks/module-narrow-refs.test.ts）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/sales/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { Customer, Product, TrackedOrder } from '../../shared/index.js';

export type SalesForFlow = {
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
