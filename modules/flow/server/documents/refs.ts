import { salesForFlow } from '../../../sales/server/index.js';
import type { Store } from '../../../core/server/index.js';
import { operationsForFlow } from '../../../operations/server/index.js';
import type { FlowDocument } from '../../shared/index.js';

/*
 * 单据的关联表（flow_refs）和到货的防重复凭据（flow_receipt_keys）的写法，各只写一处。
 * flow_refs：一张单据关联了哪些供应商、采购单、采购明细、库存品、产品、订单、生产任务、客户和收货厂区，
 * 按单据现在的内容整组重写（保存、确认、更正的替代单、管理员连带改单据都调 rewriteRefs）；查“谁引用了谁”都走这张表的索引。
 */

type Ref = Partial<Record<
  'customerId' | 'supplierId' | 'productId' | 'orderId' | 'orderLineId' |
  'purchaseId' | 'purchaseLineId' | 'stockId' | 'taskId' | 'siteId', number | null
>>;

/**
 * 按单据内容重写它在 flow_refs 里的关联（先删后写）。到货单：供应商一行，每条明细一行（库存品、采购明细和它所属的采购单）；
 * 生产任务：产品一行，每张关联订单一行；完工单：产品、成品库存和生产任务一行，每种原材料一行；
 * 送货单：客户和收货厂区分别一行，每条明细一行（订单、订单明细、库存品和订单明细的产品）。
 */
export function rewriteRefs(store: Store, id: number, doc: FlowDocument) {
  const insert = store.db.prepare(`
    INSERT INTO flow_refs(document_id,customer_id,supplier_id,product_id,order_id,order_line_id,
      purchase_id,purchase_line_id,stock_id,task_id,site_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const add = ({
    customerId = null, supplierId = null, productId = null, orderId = null, orderLineId = null,
    purchaseId = null, purchaseLineId = null, stockId = null, taskId = null, siteId = null,
  }: Ref) => insert.run(id, customerId, supplierId, productId, orderId, orderLineId,
    purchaseId, purchaseLineId, stockId, taskId, siteId);
  store.db.prepare('DELETE FROM flow_refs WHERE document_id=?').run(id);
  if (doc.kind === 'arrival') {
    const lineIds = doc.lines.flatMap((l) => l.purchaseLineId ? [l.purchaseLineId] : []);
    const purchases = new Map(operationsForFlow.purchaseLineLinks(store.db, { lineIds }).map((line) => [line.id, line.purchase_id]));
    add({ supplierId: doc.supplierId });
    for (const { stockId, purchaseLineId } of doc.lines)
      add({ stockId, purchaseLineId, purchaseId: purchaseLineId ? purchases.get(purchaseLineId) : undefined });
  }
  if (doc.kind === 'task') {
    add({ productId: doc.productId });
    for (const orderId of doc.orderIds) add({ orderId });
  }
  if (doc.kind === 'production') {
    add({ productId: doc.productId, stockId: doc.finishedStockId, taskId: doc.taskId });
    for (const m of doc.materials) add({ stockId: m.stockId });
  }
  if (doc.kind === 'delivery') {
    add({ customerId: doc.customerId });
    if (doc.siteId !== null) add({ siteId: doc.siteId });
    for (const { orderId, orderLineId, stockId } of doc.lines)
      add({
        orderId, orderLineId, stockId,
        productId: salesForFlow.records(store).order(orderId, true)?.lines.find((line) => line.id === orderLineId)?.productId,
      });
  }
}

/** 送货单号的查重写法：去掉首尾空白、全半角统一、字母大写 */
export function receiptKey(reference: string) {
  return reference.trim().normalize('NFKC').toUpperCase();
}

/** 记下这家供应商的这个送货单号已经入过库（已有就改指到这张单据：更正的替代单接手原单的号） */
export function saveReceiptKey(store: Store, supplierId: number, reference: string, documentId: number) {
  store.db
    .prepare(
      'INSERT INTO flow_receipt_keys(supplier_id,reference,document_id) VALUES(?,?,?) ON CONFLICT(supplier_id,reference) DO UPDATE SET document_id=excluded.document_id',
    )
    .run(supplierId, receiptKey(reference), documentId);
}
