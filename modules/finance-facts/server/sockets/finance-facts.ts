/**
 * 插座 financeFacts：财务从业务拿数据的唯一窗口。实现（server/index.ts）标注这个类型，
 * 财务经出口的 typeof financeFacts 拿到的就是它；验收测试在 modules/finance-facts/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import type { purchaseReturnDocumentSchema, purchaseReturnStatuses } from '../../../flow/shared/index.js';
import type { flowForFinanceFacts } from '../../../flow/server/index.js';
import type { movementSource, purchaseLineDocumentSchema } from '../../../operations/shared/index.js';
import type { FinanceSourceKind } from '../../shared/index.js';

export type PartyKind = 'customer' | 'supplier';

type Ordered = { id: number; number: string; date: string; party: string; amount: number; displayStatus: string };

type PurchaseLineFact = {
  purchaseId: number;
  purchaseNumber: string;
  quantityUnits: number;
  item: z.output<typeof purchaseLineDocumentSchema>;
  /** 算好的金额文字，没价时 null */
  amount: string | null;
};
type ReturnStatus = (typeof purchaseReturnStatuses)[number];
/** 退货单表头加原文 document */
type ReturnRow = {
  id: number;
  number: string;
  arrivalId: number;
  status: ReturnStatus;
  date: string;
  updatedAt: string;
  document: string;
};
type ReturnLine = Pick<z.output<typeof purchaseReturnDocumentSchema>['lines'][number], 'lineIndex' | 'quantity'>;

/** kind 是财务来源种类时按种类找，别的值找不到 */
export type SourceRef = { kind: string; id: string };
export type SourceStatus = 'confirmed' | 'reversed';
type DocumentHead = {
  kind: Exclude<FinanceSourceKind, 'stock'>;
  id: string;
  version: number;
  status: SourceStatus;
  date: string;
};
type AdjustmentHead = { kind: 'stock'; id: string; version: number; status: 'confirmed'; date: string };
type SourceHead = DocumentHead | AdjustmentHead;
type SourceText =
  | (DocumentHead & { number: string; at: string; text: string })
  | (AdjustmentHead & { number: string | null; at: string; text: string });

/** B 的栏目盖过 A 的同名栏目（对象展开的先后） */
type Over<A, B> = Omit<A, keyof B> & B;
/** 单据和财务之间的约定（业务管）：财务口径的结构、逐行理论金额都从单据流转的插座取 */
type FinanceContract = (typeof flowForFinanceFacts)['financeContract'];
type SourceOf<K extends FinanceSourceKind> = z.output<FinanceContract['schemas'][K]>;
type DeliveryLine = SourceOf<'delivery'>['lines'][number];
type ArrivalLine = SourceOf<'arrival'>['lines'][number];
/** 来源快照的一行：送货、到货明细合并（到货的盖过送货的），纸板资料也可缺，只有数量必有 */
export type SnapshotLine = Over<
  Partial<Over<Over<DeliveryLine, ArrivalLine>, { item: Partial<ArrivalLine['item']> }>>,
  { quantity: ArrivalLine['quantity'] }
>;
/** 来源快照：不记种类，四种来源的栏目按完工、盘点、到货、送货的先后合在一起，加单号，都可缺 */
export type SnapshotDocument = Partial<
  Over<
    Over<Over<Over<SourceOf<'production'>, SourceOf<'stock'>>, SourceOf<'arrival'>>, SourceOf<'delivery'>>,
    { number: string; lines: SnapshotLine[] }
  >
>;
export type PricedSourceKind = Extract<FinanceSourceKind, 'delivery' | 'arrival'>;
/** 逐行理论金额：算得出给精确金额，缺数量或单价时说缺什么 */
type LineValue = ReturnType<FinanceContract['deliveryLineValue']>;

export type StockKind = 'raw' | 'finished';
export type StockOrigin = keyof typeof movementSource;
/** 采购库存的流水来源编码（成本试算对外仍用它） */
export type MovementCode = (typeof movementSource)[StockOrigin];
/** 交给 read 解析的一条来源原文 */
export type RawSource = { kind: FinanceSourceKind; id: string; number: string | null; text: string };

/** 某次计算时记下的时点：这以前登记的流水才算 */
type RecordingCutoff = { ranAt: string; maxRowid: number };
export type SourceExclusion = { origins: readonly StockOrigin[]; ids: readonly string[] };
export type MovementScope = {
  dates: { from: string; to: string } | { before: string };
  after?: RecordingCutoff;
  asOf?: RecordingCutoff;
  extraIds?: readonly string[];
  excludeSources?: SourceExclusion;
  exclude?: readonly { origin: StockOrigin; sign?: 'in' | 'out'; stockKind?: StockKind }[];
};
type Movement = {
  id: string;
  stockId: number;
  quantity: number;
  origin: StockOrigin;
  sourceId: string | null;
  date: string;
  orderId: number | null;
  customerId: number | null;
  productId: number | null;
  name: string;
  kind: StockKind;
  unit: string;
  notes: string;
};
type PreviewMovement = { id: string; date: string; name: string; unit: string; quantity: number; source_kind: MovementCode };
export type BalanceScope = { start: string; end: string; asOf?: RecordingCutoff; excludeSources?: SourceExclusion };
type Balance = { stockId: number; name: string; kind: StockKind; unit: string; quantity: number };
/** 按冲销、完工的来源单据和库存品找原流水 */
export type OriginalKey = { sourceId: string; itemId: number };
export type ReversalScope = { stockIds: readonly number[]; end: string; asOf?: RecordingCutoff; excludeSources?: SourceExclusion };
type DeliveryOutflow = {
  orderId: number | null;
  customerId: number | null;
  productId: number | null;
  itemId: number;
  unit: string;
  quantity: number;
};

export type FinanceFacts = {
  parties: {
    /** 一批编号查单位名，编号类型照传入的，归档的也查得到 */
    names: <K extends number | string>(db: DatabaseSync, kind: PartyKind, ids: readonly K[]) => Map<K, string>;
    /** 选单位的名单，不含已归档 */
    options: (db: DatabaseSync, kind: PartyKind) => { id: number; name: string }[];
  };
  orders: {
    /** 按下单日期取计入接单的订单，带原状态文字 */
    between: (db: DatabaseSync, from: string, to: string) => Ordered[];
  };
  purchases: {
    /** 按采购明细编号一次查完 */
    lines: (db: DatabaseSync, ids: readonly number[]) => Map<number, PurchaseLineFact>;
    returnsOfArrivals: (db: DatabaseSync, ids: readonly number[]) => ReturnRow[];
    /** 按编号读退货单，给了 status 只读这个状态的 */
    returnRows: (db: DatabaseSync, ids: readonly number[], status?: ReturnStatus) => ReturnRow[];
    /** 把退货单原文解析成退了到货单哪几行 */
    returnLines: (row: { id: number; number: string; document: string }) => ReturnLine[];
    hasConfirmedReturn: (db: DatabaseSync, arrivalId: number) => boolean;
  };
  sources: {
    /** 全部来源种类：送货单、到货单、完工单、盘点调整流水（财务事件、观察记录的 source_kind 只收这几种） */
    kinds: () => readonly FinanceSourceKind[];
    /** 已确认、已撤销的单据和盘点流水的表头；给了 only 只交这几条 */
    heads: (db: DatabaseSync, only?: readonly SourceRef[]) => SourceHead[];
    /** 游标以后改过的来源；答不上是 null */
    changes: (db: DatabaseSync, cursor: number) => SourceRef[] | null;
    texts: (db: DatabaseSync, refs: readonly SourceRef[]) => SourceText[];
    /** 原文转成财务快照内容和指纹投影，读不出来抛错 */
    read: (source: RawSource) => {
      doc: SourceOf<FinanceSourceKind>;
      counted: unknown;
    };
    checkSnapshotDocument: (raw: unknown) =>
      | { doc: SnapshotDocument; issues?: undefined }
      | { issues: z.core.$ZodIssue[]; doc?: undefined };
    lineValue: (kind: PricedSourceKind, line: SnapshotLine) => LineValue;
    lineDisplay: (kind: PricedSourceKind, line: SnapshotLine) => { quantity: string; unit: string; price: string };
    /** 按面积计价的到货行给尺寸文字，别的 null */
    arrivalSize: (line: SnapshotLine) => string | null;
  };
  stock: {
    kinds: () => { raw: 'raw'; finished: 'finished' };
    movements: (db: DatabaseSync, q: MovementScope) => Movement[];
    previewMovement: (movement: Movement) => PreviewMovement;
    /** 期末有过流水的库存品，连同 start 以前的结存 */
    balancesBefore: (db: DatabaseSync, q: BalanceScope) => Balance[];
    /** 和 keys 逐项对应的原完工入库 */
    completionOriginals: (db: DatabaseSync, keys: readonly OriginalKey[]) => { id: string; quantity: number; date: string }[][];
    /** 和 keys 逐项对应的被冲销的原流水 */
    reversalOriginals: (db: DatabaseSync, keys: readonly OriginalKey[]) => Movement[][];
    /** 已撤销（含被更正替代）的到货单编号；给 ids 只回其中已撤销的 */
    reversedArrivals: (db: DatabaseSync, scope?: { ids: readonly string[] }) => string[];
    /** 截止时点已冲回的到货 */
    undoneArrivals: (db: DatabaseSync, q: ReversalScope) => { sourceId: string; stockId: number }[];
    /** 到货单原单和替代单的冲回日期，找不到是 null */
    arrivalReversalDates: (
      db: DatabaseSync,
      ids: readonly string[],
    ) => Map<string, { own: string | null; replaced: string | null }>;
    /** 这一天以前（含）的盘点流水编号 */
    adjustIds: (db: DatabaseSync, date: string) => string[];
    maxRowid: (db: DatabaseSync) => number;
    /** 本月有效送货的出库量，按订单、客户、产品、库存品合计 */
    deliveryOutflows: (db: DatabaseSync, period: string) => DeliveryOutflow[];
  };
};
