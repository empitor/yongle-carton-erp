/**
 * 插座 flowForDocuments：单据流转交给单据导出服务端的：导出送货单要的内容，导出前查能不能出库、交付完成时出库，按编号读单据的状态。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { Customer } from '../../../sales/shared/index.js';
import type { FlowDocView, FlowDocuments } from '../../shared/index.js';

export type FlowForDocuments = {
  /** 导出一张送货单要的：单据、客户、每行补上订单和产品的资料（取消、撤销的报错） */
  deliveryForExport: (
    store: Store, id: number,
  ) => { record: FlowDocView<'delivery'>; customer: Customer | undefined; lines: FlowDocuments['delivery']['lines'][number][] };
  documents: (store: Store) => {
    /** 按编号读一张；没有报 404 */
    get: (id: number) => FlowDocView;
    /** 导出送货单之前先按出库规则核对一遍（库存、订单、单位、规格），不通过就报错 */
    checkShippable: (id: number, who: Actor | null | undefined) => void;
    /** 导出送货单就是装车出库：待送货的核对并出库（扣库存、算进订单已发）；版本变了不出库；shipDate 是出库日不是今天时给 */
    shipDelivery: (id: number, expectedVersion: number, who: Actor | null | undefined, shipDate?: string) => FlowDocView;
  };
};
