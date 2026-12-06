/**
 * 插座 flowForFinanceFacts：单据流转交给财务取数服务端的：单据表头和原文、按编号找单据、已撤销的到货单、
 * 游标以后改过的单据、采购退货，还有单据和财务之间的约定（financeContract：财务口径、单据内容结构、转换、来源指纹、逐行理论金额）。
 * 全是读，不改库；编号给空列表回空的。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';
import type { z } from 'zod';
import type { FlowDocument, FlowDocuments, FlowKind, flowStatus, purchaseReturnStatuses } from '../../shared/index.js';
import type { FinanceSource, FinanceSourceKind, financeSourceSchemas } from '../../shared/finance-source.js';
import type { operationsSharedForFlow } from '../../../operations/shared/index.js';

/** 单据存的状态：待核对、已生效、已取消、已撤销 */
export type FlowStatus = (typeof flowStatus)[keyof typeof flowStatus];
type ReturnStatus = (typeof purchaseReturnStatuses)[number];
/** 单据表头：编号是文字（财务来源编号） */
type DocumentHead = { id: string; kind: FlowKind; status: FlowStatus; version: number; date: string };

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

export type FlowForFinanceFacts = {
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
