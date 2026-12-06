/**
 * 插座 flowForOverview：单据流转交给业务总览服务端的：记录详情、关联业务、工作台读单据，仓库日报的到货和送货记录、
 * 待办条数、当天要做的生产任务；经营概况的金额、工作台的张数、单据引用的记录和有关的单据、订单挂的任务和送货单。
 * 共用层给业务总览的是 flowSharedForOverview（modules/flow/shared/）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { Store } from '../../../core/server/index.js';
import type { ArrivalDaily, DeliveryDaily, FlowDocView, FlowKind } from '../../shared/index.js';
import type { ReferencingDocuments } from './referencing-documents.js';

/** 日报按哪几张单据组装：flowIds 只组装这几张，includeArchived 含归档的 */
type DailySelection = { flowIds?: readonly number[]; includeArchived?: boolean };
/** 日期段，两头都可空（不限） */
export type DateRange = { start?: string; end?: string };
/** 有关的单据：引用这几张订单、采购单的，或直接引用这条记录（模块和编号）的 */
export type RelatedScope = { orderIds: readonly number[]; purchaseIds: readonly number[]; record?: { module: string; id: number } };
/** 单据和引用的记录的关联（flow_refs 一行） */
type ParentLink = {
  document_id: number;
  customer_id: number | null;
  supplier_id: number | null;
  product_id: number | null;
  order_id: number | null;
  order_line_id: number | null;
  purchase_id: number | null;
  purchase_line_id: number | null;
  stock_id: number | null;
  task_id: number | null;
  site_id: number | null;
};

export type FlowForOverview = {
  /** 这段日期里已生效的到货单或送货单的金额（缺数量、单价的说缺什么），归档照算 */
  confirmedFacts: (
    store: Store, kind: 'arrival' | 'delivery', range: DateRange,
  ) => { id: number; number: string; value: { cents: number } | { lacking: 'quantity' | 'price' } }[];
  /** 这天已生效的这种单据有几张；includeArchived 是含归档的 */
  countConfirmed: (store: Store, kind: FlowKind, date: string, includeArchived: boolean) => number;
  /** 一张单据引用的记录 */
  parentLinks: (store: Store, documentId: number) => ParentLink[];
  /** 有关的单据编号：引用的单据，再加挂在它们上面的完工等登记 */
  relatedDocumentIds: (store: Store, scope: RelatedScope) => Set<number>;
  /** 几张订单各自的生产任务和送货单（含归档的），和 orderIds 一一对应 */
  orderDocuments: (store: Store, orderIds: readonly number[]) => { tasks: FlowDocView<'task'>[]; deliveries: FlowDocView<'delivery'>[] }[];
  /** 引用了这些订单、采购明细或生产任务的单据编号（形状见 referencing-documents.ts） */
  referencingDocuments: ReferencingDocuments;
  /** 单据的读法（和单据页同一份） */
  documents: (store: Store) => {
    /** 按编号读一张；kind 给了必须是这种；没有报 404 */
    get: <K extends FlowKind = FlowKind>(id: number, kind?: K) => FlowDocView<K>;
    /** 按种类读单据：includeArchived 含归档的，workbenchDate 按工作台那天，ids 只读这几张 */
    list: <K extends FlowKind = FlowKind>(
      kind?: K, includeArchived?: boolean, workbenchDate?: string, ids?: readonly number[],
    ) => FlowDocView<K>[];
    /** 还是草稿的单据编号；kind 给了只看这种 */
    draftIds: (kind?: FlowKind) => number[];
    /** 没归档、没做完的生产任务有几张（active），其中计划在 date 这天的有几张（planned） */
    openTaskCounts: (date: string) => { active: number; planned: number };
  };
  /** 仓库日报的读法 */
  daily: (store: Store) => {
    /** 到货、送货记录；workbenchDate 给了按工作台那天 */
    records: {
      (kind: 'arrival', workbenchDate?: string, selection?: DailySelection): ArrivalDaily[];
      (kind: 'delivery', workbenchDate?: string, selection?: DailySelection): DeliveryDaily[];
    };
    /** 还没核对的（待入库、待送货）有几张，不分日期、不含已归档的 */
    pendingCount: (kind: 'arrival' | 'delivery') => number;
    /** 今日页的生产任务：挂在这几张订单上的和计划在这天的；不含已归档的 */
    tasksFor: (date: string, orderIds: readonly number[]) => FlowDocView<'task'>[];
  };
};
