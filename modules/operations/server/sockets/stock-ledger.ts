/**
 * 插座 stockLedger：采购库存交给单据流转服务端的写函数：写流水、重算结余、留修订、改挂，库存品、采购单、订货单的版本号，
 * 采购明细的关联、已到货和内容（只有采购库存写这几张表；都在调用方的事务里）。
 * 实现（server/ledger/ledger.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { Actor, Store } from '../../../core/server/index.js';
import type { StockItemBaseView } from '../../shared/operations-views.js';

/** 要写的一笔流水：数量都是千分之一的整数；action 是 in、out、purchase、adjust 等 */
export type MovementInput = {
  stockId: number;
  action: string;
  delta: number;
  before: number;
  after: number;
  sourceKind: string;
  sourceId: string | null;
  purchaseLineId?: number | null;
  orderId?: number | null;
  date: string;
  notes: string;
  actor: Actor;
};
/** 库存品档案里跟到采购明细上的内容 */
export type StockLineContent = Pick<
  StockItemBaseView, 'name' | 'unit' | 'specification' | 'length' | 'width' | 'height' | 'dimensionUnit' | 'material' | 'flute' | 'notes'
>;

export type StockLedger = {
  /** 库存数量（千分整数）能存的上限，和流水表的 CHECK 一致；结余超过它不许记 */
  maxUnits: number;
  /** 写一笔流水，返回流水号；库存品版本号由调用方另换 */
  insertMovement: (store: Store, m: MovementInput) => string;
  /** 按入账顺序重算每个库存品流水的前后结余，只改对不上的；会变负时调 negative 报错 */
  rebalanceMovements: (store: Store, negative: (itemName: string) => never) => void;
  /** 改写、删除一笔流水前留下原值和要改成的值（删除时 after 是 null） */
  recordMovementRevision: (
    store: Store, actor: { id: string; name: string }, reason: string, before: Record<string, unknown>, after: Record<string, unknown> | null,
  ) => void;
  /** 流水改挂到另一张单据、订单名下；sourceId 给 null 是不再挂单据，notes 给了一起换 */
  relinkMovement: (store: Store, id: string, to: { sourceKind: string; sourceId: string | null; orderId: number | null; notes?: string }) => void;
  /** 管理员解除采购明细关联：先记修订，再去掉流水上的关联 */
  detachPurchaseLineMovements: (store: Store, purchaseLineId: number, actor: Actor) => void;
  /** 管理员改了库存品档案：采购明细里的库存品内容跟着对齐 */
  alignPurchaseLinesForStock: (store: Store, stockId: number, content: StockLineContent) => void;
  /** 库存品版本号加一 */
  touchStockItems: (store: Store, ids: Iterable<number>) => void;
  /** 采购单版本号加一；给 at 时同时改更新时间 */
  touchPurchases: (store: Store, ids: Iterable<number>, at?: string) => void;
  /** 订货单版本号加一 */
  touchOrderBatch: (store: Store, id: number, at: string) => void;
  /** 采购明细关联的库存品 */
  setPurchaseLineStock: (store: Store, purchaseLineId: number, stockId: number | null) => void;
  /** 采购明细的已到货缓存 */
  setPurchaseLineReceived: (store: Store, purchaseLineId: number, receivedUnits: number) => void;
  /** 采购明细的已到货清零 */
  resetPurchaseLineReceived: (store: Store, purchaseLineId: number) => void;
  /** 读一行采购明细的内容（document 列；读不出来按库里的数据报） */
  readPurchaseLineDocument: (text: string, lineId: number) => StockLineContent & {
    unitPrice: string | null;
    priceBasis: 'quantity' | 'area';
  };
};
