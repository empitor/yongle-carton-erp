/**
 * 插座 flowReads：单据流转给几家共用的只读窗口（财务取数、数据管理、单据导出、识别导入、业务总览）：
 * 单据表头和原文、关联编号、版本号、采购退货、AI 识别用的到货原件、送货单导出要的内容、订单挂的任务和送货单，
 * 还有单据和财务之间的约定（financeContract：财务口径、单据内容结构、转换、来源指纹、逐行理论金额）。
 * 全是读，不改库；编号给空列表回空的。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import type { Store } from '../../../core/server/index.js';
import type { Customer } from '../../../sales/shared/index.js';
import type { FlowDocument, FlowDocuments, FlowDocView, FlowKind, flowStatus, purchaseReturnStatuses } from '../../shared/index.js';
import type { arrivalSourceDocument } from '../../shared/arrival-source-document.js';
import type { FinanceSource, FinanceSourceKind, financeSourceSchemas } from '../../shared/finance-source.js';
import type { operationsSharedForFlow } from '../../../operations/shared/index.js';

/** 单据存的状态：待核对、已生效、已取消、已撤销 */
export type FlowStatus = (typeof flowStatus)[keyof typeof flowStatus];
type ReturnStatus = (typeof purchaseReturnStatuses)[number];
/** 日期段，两头都可空（不限） */
export type DateRange = { start?: string; end?: string };
/** 有关的单据：引用这几张订单、采购单的，或直接引用这条记录（模块和编号）的 */
export type RelatedScope = { orderIds: readonly number[]; purchaseIds: readonly number[]; record?: { module: string; id: number } };
/** 到货原件按编号、按文件指纹（最新一条）或全部（上传时间倒序）读 */
export type ArrivalSourceScope = { ids: readonly string[] } | { hash: string } | { all: true };
/** 到货原件存的内容：识别结果、提示词版本、识别时间、最后一次失败 */
type SourceContent = z.output<typeof arrivalSourceDocument>;
/** 单据表头：编号是文字（财务来源编号） */
type DocumentHead = { id: string; kind: FlowKind; status: FlowStatus; version: number; date: string };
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

/** 一行的理论金额：算出来是精确金额文字（元），算不出来是缺的那一样和原因 */
export type LineValue = { exact: string } | { lacking: 'quantity' | 'price'; message: string };
/** 送货单一行算金额要用的：数量、单位、单价 */
export type DeliveryValueLine = { unit?: unknown; quantity?: unknown; unitPriceExact?: unknown };
/** 到货单一行算金额要用的：实际入库数量、纸板资料、单价和计价方式 */
export type ArrivalValueLine = {
  stockedQuantity?: unknown;
  item?: Parameters<typeof operationsSharedForFlow.sheetArea>[0] | null;
  /** 单价文字；老的财务快照里可能是数字 */
  unitPrice?: string | number | null;
  priceBasis?: string | null;
};
/** 业务交给财务的完整内容：单据是库里的内容（不带种类），盘点流水是拼出来的那几项 */
export type BusinessContents = Pick<FlowDocuments, 'delivery' | 'arrival' | 'production'> & { stock: FinanceSource<'stock'> };

export type FlowReads = {
  /** 按退货单编号或到货单圈采购退货（带原文）；给了 status 只取这个状态的 */
  returnRows: (
    db: DatabaseSync, by: 'id' | 'arrivalId', ids: readonly number[], status?: ReturnStatus,
  ) => { id: number; number: string; arrivalId: number; status: ReturnStatus; date: string; updatedAt: string; document: string }[];
  /** 这张到货单有没有已生效的采购退货 */
  hasConfirmedReturn: (db: DatabaseSync, arrivalId: number) => boolean;
  /** 读出一张退货单原文里的退货行（第几行、数量） */
  readReturnLines: (row: { id: number; number: string; document: string }) => { lineIndex: number; quantity: string }[];
  /** 这几种、这几个状态的单据表头；给了 ids 只看这几张 */
  documentHeads: (db: DatabaseSync, kinds: readonly FlowKind[], statuses: readonly FlowStatus[], ids?: readonly string[]) => DocumentHead[];
  /** 这几张单据（还要是这几个状态的）的单号、登记时间和原文 */
  documentTexts: (
    db: DatabaseSync, refs: readonly { kind: FlowKind; id: string }[], statuses: readonly FlowStatus[],
  ) => (DocumentHead & { number: string; at: string; text: string })[];
  /** 已撤销的到货单和替代它的更正单（没有是 null）；给了 ids 只看这几张 */
  reversedArrivalLinks: (db: DatabaseSync, scope?: { ids: readonly string[] }) => { id: string; replacedBy: string | null }[];
  /** 按编号原文找单据表头；requestedId 是原文，id 是单据的正式编号 */
  documentsByIds: (db: DatabaseSync, ids: readonly string[]) => (DocumentHead & { requestedId: string })[];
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
  /** 到货原件（不带文件）：编号、文件名、指纹、格式、上传时间和存的内容 */
  arrivalSources: (
    store: Store, scope: ArrivalSourceScope,
  ) => (SourceContent & { id: string; hash: string; format: string; fileName: string; createdAt: string })[];
  /** 到货原件的识别进度：编号 → 失败的状态、识别出来没有 */
  arrivalSourceStates: (store: Store, ids: readonly string[]) => Map<string, { id: string; errorState: string | undefined; recognized: boolean }>;
  /** 一个到货原件的文件和存的内容；没有是 undefined */
  arrivalSourceFile: (
    store: Store, id: string,
  ) => { file_name: string; hash: string; bytes: Uint8Array; document: SourceContent } | undefined;
  /** 导出一张送货单要的：单据、客户、每行补上订单和产品的资料（取消、撤销的报错） */
  deliveryForExport: (
    store: Store, id: number,
  ) => { record: FlowDocView<'delivery'>; customer: Customer | undefined; lines: FlowDocuments['delivery']['lines'][number][] };
  /** 到货单（含归档的）的单号、状态、锁没锁：编号 → 表头，找不到的不在里面 */
  arrivalHeads: (store: Store, ids: readonly number[]) => Map<number, { number: string; status: string; locked: boolean }>;
  /** 单据的版本号、单号（含归档的），按编号排；不给种类是全部 */
  documentVersions: (store: Store, kind?: FlowKind) => { id: number; version: number; number: string; archived: number }[];
  /** 这种单据里引用了这些客户、供应商、订单、采购明细或生产任务的编号 */
  referencingDocuments: (
    store: Store, kind: FlowKind, column: 'customer_id' | 'supplier_id' | 'order_id' | 'purchase_line_id' | 'task_id', ids: readonly number[],
  ) => number[];
  /** 原件的文件名：原件编号 → 文件名 */
  sourceFileNames: (store: Store, ids: readonly string[]) => Map<string, string>;
  /** 单据里记的往来单位名（送货单的客户、到货单的供应商）有这段文字的编号（含归档的，不分大小写） */
  documentsByPartyName: (store: Store, kind: 'arrival' | 'delivery', text: string) => number[];
  /** 几张订单各自的生产任务和送货单（含归档的），和 orderIds 一一对应 */
  orderDocuments: (store: Store, orderIds: readonly number[]) => { tasks: FlowDocView<'task'>[]; deliveries: FlowDocView<'delivery'>[] }[];
  /** 这条连接在游标以后增删改过的单据编号；这条连接没装上记号是 null */
  changedDocuments: (db: DatabaseSync, cursor: number) => string[] | null;
  /**
   * 单据和财务之间的约定（归业务管，实现在 modules/flow/server/documents/finance-source.ts、documents/document-value.ts）：
   * 业务改单据结构时在业务这边编译报错，财务代码不跟着改
   */
  financeContract: {
    /** 每种来源（送货、到货、完工单、盘点流水）的财务口径：财务事件快照的 doc 只存它 */
    schemas: typeof financeSourceSchemas;
    /** 一种单据库里内容的结构：核对 document 列解析出来的对象，带上种类 */
    documentSchema: <K extends FlowKind>(kind: K) => z.ZodType<FlowDocument<K>>;
    /** 业务的完整内容转成财务口径：只留财务点名的几项 */
    toFinanceSource: <K extends FinanceSourceKind>(kind: K, content: BusinessContents[K]) => FinanceSource<K>;
    /** 算进来源指纹的内容：归“算”的栏目，按财务口径的名字取，键排好；财务按它算 sha256 */
    fingerprint: (kind: FinanceSourceKind, content: unknown) => unknown;
    /** 送货单一行的理论金额（按单据上的单价，不另加税） */
    deliveryLineValue: (line: DeliveryValueLine) => LineValue;
    /** 到货单一行的理论金额：按实际入库数量和计价单位（按张或按面积），入库 0 张的是 0 */
    arrivalLineValue: (line: ArrivalValueLine) => LineValue;
  };
};
