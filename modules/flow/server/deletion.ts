import { rows } from '../schema/rows.js';
import { z } from 'zod';
// 单据流转的表在删除、初始化时怎么处理（登记接口见 modules/core/server/records/deletion-rules.ts），
// 采购单、库存品怎么读和挂着单据时什么时候不能归档（登记到删除归档）。由本模块的 index.ts 引入。
import { type Store } from '../../core/server/index.js';
import type { DeletionGraph, DeletionRow } from '../../core/server/index.js';
import { count, exists, many, one, parseStoredJson, registerRecordKinds, registerReset, registerTableDeletion, deletionOps } from '../../core/server/index.js';
import { lifecycleRegistry } from '../../lifecycle/server/index.js';
import { operationsForFlow } from '../../operations/server/index.js';
import { salesReads, salesForFlow } from '../../sales/server/index.js';
import { flowEntity, type FlowDocument, type FlowKind, flowKinds, flowStatus } from '../shared/index.js';
import { flowDocumentSchema } from './documents/document-schema.js';
import type { RecordEntity } from '../../operations/shared/index.js';
import { documentOf, storedDocuments } from './documents/read.js';
import { flowDocumentContent } from './documents/document-store.js';
import { readReturnDocument } from './documents/return-document.js';
import { FlowService } from './rules/service.js';

const draftState = rows.flow_documents.pick({ kind: true, status: true }),
  documentId = rows.flow_documents.pick({ id: true });
const flowKindSchema = z.enum(flowKinds);
/** 删除引擎读到的一行单据（规划时读了编号、单号、kind、document 列）的内容 */
const rowDocument = (row: DeletionRow) =>
  documentOf({ id: Number(row.id), number: String(row.number), kind: String(row.kind), document: String(row.document) });

/** 清掉在单据内容里与外键一起写入的关联，沿用各单据结构对空值的要求。 */
function clearMirror(field: string, mode: 'remove' | 'null') {
  return (row: DeletionRow) => {
    const kind = flowKinds.find((k) => k === row.kind);
    if (!kind || typeof row.document !== 'string')
      throw new Error('登记了镜像字段的只有单据表，这一行不是单据（rowid ' + row.__rowid + '）');
    const where = 'flow_documents.document（单据 ' + row.__rowid + '）';
    const content = parseStoredJson(flowDocumentSchema(kind).transform(flowDocumentContent), row.document, where);
    const next = mode === 'remove'
      ? Object.fromEntries(Object.entries(content).filter(([key]) => key !== field))
      : { ...content, [field]: null };
    return { column: 'document', value: JSON.stringify(next) };
  };
}

function patchDocument(g: DeletionGraph, table: 'flow_documents' | 'purchase_returns', row: DeletionRow, doc: unknown, field: string) {
  g.patch(table, row, { document: JSON.stringify(doc) }, { column: 'document', field });
}
type Deleted = Record<'orders' | 'lines' | 'products' | 'stocks' | 'suppliers' | 'customers', Set<unknown>>;
/** 单据引用的供应商、客户、产品、库存品、订单、订单明细删了：整张单据跟着删 */
function referencesDeleted(doc: FlowDocument, d: Deleted) {
  switch (doc.kind) {
    case 'arrival':
      return d.suppliers.has(doc.supplierId);
    case 'task':
      return d.products.has(doc.productId);
    case 'production':
      return d.products.has(doc.productId) || d.stocks.has(doc.finishedStockId) || doc.materials.some((m) => d.stocks.has(m.stockId));
    case 'delivery':
      return (
        d.customers.has(doc.customerId) ||
        doc.lines.some((l) => d.orders.has(l.orderId) || d.lines.has(l.orderLineId) || d.stocks.has(l.stockId))
      );
  }
}

// 四种单据能归档、删了留墓碑：归档标记和墓碑里记成 flow_<种类>（modules/core/server/records/kinds/record-kinds.ts）
registerRecordKinds('单据流转', flowKinds.map(flowEntity));

const flowDocumentsForDeletion =
  'SELECT rowid AS __rowid,id,kind,number,status,version,order_batch_id,correction_of,replaced_by,document FROM flow_documents';

const flowRefColumns = [
  'customer_id', 'supplier_id', 'product_id', 'order_id', 'order_line_id',
  'purchase_id', 'purchase_line_id', 'stock_id', 'task_id', 'site_id',
] as const;

/** 索引表可同时解除多项引用，没有版本列或列级触发器。缺键保留原值，显式 null 才置空。 */
function updateRefsForDeletion(db: DatabaseSync, rowid: number, values: Parameters<DeletionGraph['patch']>[2]) {
  if (Object.keys(values).some((key) => !flowRefColumns.some((column) => column === key))) return undefined;
  const bindings = flowRefColumns.flatMap((column) => [Number(Object.hasOwn(values, column)), values[column] ?? null]);
  return db.prepare(`
    UPDATE flow_refs SET
      customer_id=CASE WHEN ? THEN ? ELSE customer_id END,
      supplier_id=CASE WHEN ? THEN ? ELSE supplier_id END,
      product_id=CASE WHEN ? THEN ? ELSE product_id END,
      order_id=CASE WHEN ? THEN ? ELSE order_id END,
      order_line_id=CASE WHEN ? THEN ? ELSE order_line_id END,
      purchase_id=CASE WHEN ? THEN ? ELSE purchase_id END,
      purchase_line_id=CASE WHEN ? THEN ? ELSE purchase_line_id END,
      stock_id=CASE WHEN ? THEN ? ELSE stock_id END,
      task_id=CASE WHEN ? THEN ? ELSE task_id END,
      site_id=CASE WHEN ? THEN ? ELSE site_id END
    WHERE rowid=?`
  ).run(...bindings, rowid);
}

lifecycleRegistry.registerImpactDisplay({
  flow_documents(row, action, context) {
    if (action !== 'detach') return {};
    const removedMovements = operationsForFlow.movementDeletion.removedForDocument(context, Number(row.id));
    return removedMovements ? { removedMovements } : {};
  },
});

registerTableDeletion({
  module: '单据流转',
  tables: {
    flow_documents: {
      record: 'tracked',
      update(db, rowid, values) {
        switch (deletionOps.patchFields(values)) {
          case 'document':
            return db.prepare(
              'UPDATE flow_documents SET document=?,version=version+1 WHERE rowid=?',
            ).run(values.document, rowid);
          case 'correction_of,document':
            return db.prepare(
              'UPDATE flow_documents SET correction_of=?,document=?,version=version+1 WHERE rowid=?',
            ).run(values.correction_of, values.document, rowid);
          case 'document,order_batch_id':
            return db.prepare(
              'UPDATE flow_documents SET document=?,order_batch_id=?,version=version+1 WHERE rowid=?',
            ).run(values.document, values.order_batch_id, rowid);
          case 'correction_of,document,order_batch_id':
            return db.prepare(
              `UPDATE flow_documents SET correction_of=?,document=?,order_batch_id=?,
               version=version+1 WHERE rowid=?`,
            ).run(values.correction_of, values.document, values.order_batch_id, rowid);
          case 'document,replaced_by':
            return db.prepare(
              'UPDATE flow_documents SET document=?,replaced_by=?,version=version+1 WHERE rowid=?',
            ).run(values.document, values.replaced_by, rowid);
          case 'correction_of,document,replaced_by':
            return db.prepare(
              'UPDATE flow_documents SET correction_of=?,document=?,replaced_by=?,version=version+1 WHERE rowid=?',
            ).run(values.correction_of, values.document, values.replaced_by, rowid);
          case 'document,order_batch_id,replaced_by':
            return db.prepare(
              'UPDATE flow_documents SET document=?,order_batch_id=?,replaced_by=?,version=version+1 WHERE rowid=?',
            ).run(values.document, values.order_batch_id, values.replaced_by, rowid);
          case 'correction_of,document,order_batch_id,replaced_by':
            return db.prepare(
              `UPDATE flow_documents SET correction_of=?,document=?,order_batch_id=?,replaced_by=?,
               version=version+1 WHERE rowid=?`,
            ).run(values.correction_of, values.document, values.order_batch_id, values.replaced_by, rowid);
          default: return undefined;
        }
      },
      remove: (db, rowid) => db.prepare('DELETE FROM flow_documents WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, flowDocumentsForDeletion),
      readSelected: (db, id, kind) => one(db, deletionOps.rowSchema, flowDocumentsForDeletion + ' WHERE id=? AND kind=?', id, kind),
      auditEntity: (row) => flowEntity(flowKindSchema.parse(row.kind)),
      readForAudit: (db, rowid) => one(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,* FROM flow_documents WHERE rowid=?', rowid,
      ),
    },
    flow_refs: {
      update: updateRefsForDeletion,
      remove: (db, rowid) => db.prepare('DELETE FROM flow_refs WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(
        db, deletionOps.rowSchema,
        'SELECT rowid AS __rowid,document_id,customer_id,supplier_id,product_id,order_id,order_line_id,purchase_id,purchase_line_id,stock_id,task_id,site_id FROM flow_refs',
      ),
    },
    flow_receipt_keys: {
      remove: (db, rowid) => db.prepare('DELETE FROM flow_receipt_keys WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,supplier_id,reference,document_id FROM flow_receipt_keys'),
    },
    flow_file_uses: {
      remove: (db, rowid) => db.prepare('DELETE FROM flow_file_uses WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,hash,document_id FROM flow_file_uses'),
    },
    purchase_returns: {
      update(db, rowid, values) {
        if (deletionOps.patchFields(values) !== 'document') return undefined;
        return db.prepare(
          'UPDATE purchase_returns SET document=?,version=version+1 WHERE rowid=?',
        ).run(values.document, rowid);
      },
      remove: (db, rowid) => db.prepare('DELETE FROM purchase_returns WHERE rowid=?').run(rowid),
      readForPlan: (db) => many(
        db, deletionOps.rowSchema,
        'SELECT rowid AS __rowid,id,number,arrival_id,status,version,document FROM purchase_returns',
      ),
    },
  },
  // 单据表上这三个外键列在 document 里有同名字段（列和 document 同写，见 document-store.ts）：
  // 批次、原单、替代单删了，引擎把列置空的同一句里把 document 里的字段也清掉
  mirrors: {
    flow_documents: {
      order_batch_id: clearMirror('orderBatchId', 'remove'), // 输入结构里它不能是 null，所以去掉键
      correction_of: clearMirror('correctionOf', 'null'),
      replaced_by: clearMirror('replacedBy', 'remove'), // 原单仍是已撤销，只是不再指向被删的替代单
    },
  },
  // 影响清单里的叫法：不露内部编号（flow-1-1、#3），用到货单号、采购单号、日期给人看。
  // 表名由界面另外显示（modules/lifecycle/web/DeletionImpact.tsx），这里不再重复
  label(table, row, g) {
    const flowNumber = (id: unknown) => {
      const number: unknown = g.byId('flow_documents').get(Number(id))?.number;
      return typeof number === 'string' ? number : undefined;
    };
    if (table === 'flow_refs') return (flowNumber(row.document_id) || '单据') + ' 的关联';
  },
  planners: [
    {
      // 单据 JSON 里的引用：引用的客户、产品、库存品、订单等删了，单据跟着删或解除引用
      phase: 'cascade',
      order: 10,
      run(g) {
        let progress = false;
        const deleted = { ...salesReads.deletionIds(g), ...operationsForFlow.deletionIds(g) };
        const deletedFlows = g.ids('flow_documents');
        for (const row of g.rows('flow_documents')) {
          if (g.gone('flow_documents', row)) continue;
          const doc = rowDocument(g.changed('flow_documents', row)),
            before = JSON.stringify(doc);
          if (referencesDeleted(doc, deleted)) {
            progress = g.remove('flow_documents', row) || progress;
            continue;
          }
          // 更正关系、订货批次是单据表上的外键列，由通用的外键规划置空并清掉 document 里的同名字段（上面的 mirrors）
          // 解除的是哪种关联记下来（订单、生产任务、库存品、采购明细），影响清单按它显示，不笼统写“单据内关联”
          const fields = new Set<string>();
          if (doc.kind === 'task' && doc.orderIds.some((id) => deleted.orders.has(id))) {
            doc.orderIds = doc.orderIds.filter((id) => !deleted.orders.has(id));
            fields.add('order_id');
          }
          if (doc.kind === 'production' && deletedFlows.has(doc.taskId)) {
            doc.taskId = null;
            fields.add('task_id');
          }
          if (doc.kind === 'arrival')
            for (const l of doc.lines) {
              if (deleted.stocks.has(l.stockId)) {
                l.stockId = null;
                fields.add('stock_id');
              }
              if (
                (l.purchaseLineId !== null && deleted.purchaseLines.has(l.purchaseLineId)) ||
                (l.purchaseId != null && deleted.purchases.has(l.purchaseId))
              ) {
                l.purchaseLineId = null;
                l.purchaseId = null;
                l.purchaseNumber = '';
                fields.add('purchase_line_id');
              }
            }
          if (JSON.stringify(doc) !== before)
            for (const field of fields) patchDocument(g, 'flow_documents', row, flowDocumentContent(doc), field);
        }
        return progress;
      },
    },
    {
      // 通用外键规划前删掉独立的厂区引用行，同时解除仍保留的送货单内的厂区引用。
      phase: 'cascade',
      order: 20,
      run(g) {
        const sites = salesForFlow.deletedSiteIds(g);
        if (!sites.size) return false;
        let progress = false;
        for (const ref of g.rows('flow_refs')) {
          if (g.gone('flow_refs', ref) || !sites.has(ref.site_id)) continue;
          progress = g.remove('flow_refs', ref) || progress;
          const row = g.byId('flow_documents').get(ref.document_id);
          if (!row || g.gone('flow_documents', row)) continue;
          const doc = rowDocument(g.changed('flow_documents', row));
          if (doc.kind === 'delivery' && doc.siteId === ref.site_id)
            patchDocument(g, 'flow_documents', row, flowDocumentContent({ ...doc, siteId: null }), 'site_id');
        }
        return progress;
      },
    },
    {
      // 保留下来的采购退货：被删的库存品、采购明细不能留在退货明细里（编号会被重用）
      phase: 'cascade',
      order: 40,
      run(g) {
        const { stocks: deletedStocks, purchaseLines: deletedPurchaseLines } = operationsForFlow.deletionIds(g);
        for (const row of g.rows('purchase_returns')) {
          if (g.gone('purchase_returns', row)) continue;
          const changed = g.changed('purchase_returns', row),
            doc = readReturnDocument({ id: Number(changed.id), number: String(changed.number), document: String(changed.document) }),
            before = JSON.stringify(doc);
          const fields = new Set<string>();
          for (const l of doc.lines) {
            if (deletedStocks.has(l.stockId)) {
              l.stockId = null;
              fields.add('stock_id');
            }
            if (deletedPurchaseLines.has(l.purchaseLineId)) {
              l.purchaseLineId = null;
              fields.add('purchase_line_id');
            }
          }
          if (JSON.stringify(doc) !== before) for (const field of fields) patchDocument(g, 'purchase_returns', row, doc, field);
        }
      },
    },
    {
      // 删除单据不强迫撤销已经发生的库存：按库存处理方式，被删单据的出入库流水一起删（库存重算），
      // 或者留着、来源改成 database-maintenance（界面叫“系统维护”流水）
      phase: 'after',
      order: 10,
      run(g) {
        operationsForFlow.movementDeletion.unlinkSources(g, g.ids('flow_documents'), g.ids('purchase_returns'));
      },
    },
    {
      // 单据 JSON 里的流水编号也是引用，不能在删掉流水后留下失效编号
      phase: 'after',
      order: 20,
      run(g) {
        const deletedMovements = operationsForFlow.movementDeletion.ids(g);
        if (!deletedMovements.size) return;
        for (const row of g.rows('flow_documents')) {
          if (g.gone('flow_documents', row)) continue;
          const doc = rowDocument(g.changed('flow_documents', row));
          if (doc.movements?.some((id) => deletedMovements.has(id))) {
            doc.movements = doc.movements.filter((id) => !deletedMovements.has(id));
            patchDocument(g, 'flow_documents', row, flowDocumentContent(doc), 'movements');
          }
        }
      },
    },
  ],
  // 选的全是这一种、还没核对的单据：没动库存也没进账，有编辑权限就能删
  draftOnly: (store, kind, ids) =>
    ids.every((id) => {
      const r = one(store.db, draftState, 'SELECT kind,status FROM flow_documents WHERE id=?', id);
      return !!r && r.kind === kind && r.status === flowStatus.draft;
    }),
  afterDeletion: recomputeAfterFlowDeletion,
});

/** 删除后重算（没删到单据也算库存结余、订单合计），受影响订单另重算进度：单据挂着哪些订单（完工单从生产任务找） */
function recomputeAfterFlowDeletion(store: Store, changed: readonly { table: string; row: DeletionRow }[]) {
  const taskOrderIds = (taskId: number) =>
    storedDocuments(store, [taskId]).flatMap(({ document }) => (document.kind === 'task' ? document.orderIds : []));
  const orderIds = changed.flatMap(({ table, row }) => {
    if (table !== 'flow_documents') return [];
    const d = rowDocument(row);
    return d.kind === 'task'
      ? d.orderIds
      : d.kind === 'delivery'
        ? d.lines.map((l) => l.orderId)
        : d.kind === 'production' && d.taskId
          ? taskOrderIds(d.taskId)
          : [];
  });
  new FlowService(store).recomputeAfterMaintenance(orderIds);
}

/** 挂着还没核对的单据就不能归档（几类记录共用，最先查）：hasDraft 按 flow_refs 里记这类记录的那一列查 */
function draftBlocker<E extends RecordEntity>(entity: E, hasDraft: (store: Store, id: number) => boolean) {
  const check = (store: Store, id: number) => (hasDraft(store, id) ? '还有没核对的关联单据，不能归档' : null);
  lifecycleRegistry.registerArchiveBlocker({ module: '单据流转', entity, order: 10, check });
}
const draft = flowStatus.draft;
draftBlocker('orders', (store, id) =>
  exists(store.db, 'SELECT 1 FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id WHERE r.order_id=? AND d.status=? LIMIT 1', id, draft),
);
draftBlocker('purchases', (store, id) =>
  exists(store.db, 'SELECT 1 FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id WHERE r.purchase_id=? AND d.status=? LIMIT 1', id, draft),
);
draftBlocker('stock_items', (store, id) =>
  exists(store.db, 'SELECT 1 FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id WHERE r.stock_id=? AND d.status=? LIMIT 1', id, draft),
);
lifecycleRegistry.registerArchiveBlocker({
  module: '单据流转',
  entity: 'purchases',
  order: 20,
  check: (_store, _id, row) =>
    row.baseStatus !== '已取消' && row.lines.some((l) => l.receivedUnits < l.quantityUnits) ? '这张采购单还没到齐，不能归档' : null,
});
// 成品还有没做完的生产任务不能归档（排在库存不是零之后、没到齐的采购之前）；只组装这个产品已下达的任务，不读全部任务
lifecycleRegistry.registerArchiveBlocker({
  module: '单据流转',
  entity: 'stock_items',
  order: 30,
  check(store, _id, row) {
    if (row.kind !== 'finished' || !row.productId) return null;
    const task = 'task' satisfies FlowKind;
    const taskIds = many(
      store.db,
      documentId,
      'SELECT DISTINCT d.id FROM flow_refs r JOIN flow_documents d ON d.id=r.document_id WHERE r.product_id=? AND d.kind=? AND d.status=?',
      row.productId,
      task,
      flowStatus.confirmed,
    ).map((r) => r.id);
    const unfinished =
      taskIds.length > 0 &&
      new FlowService(store)
        .list(task, true, undefined, taskIds)
        .some((t) => t.productId === row.productId && t.status === flowStatus.confirmed && Number(t.completed || 0) < Number(t.quantity));
    return unfinished ? '这个成品还有未完成的生产任务，不能归档' : null;
  },
});

registerReset({
  module: '单据流转',
  priority: 30,
  tables: {
    flow_file_uses: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM flow_file_uses'),
      clear: (db) => db.exec('DELETE FROM flow_file_uses'),
    },
    flow_receipt_keys: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM flow_receipt_keys'),
      clear: (db) => db.exec('DELETE FROM flow_receipt_keys'),
    },
    flow_refs: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM flow_refs'),
      clear: (db) => db.exec('DELETE FROM flow_refs'),
    },
    flow_task_progress: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM flow_task_progress'),
      clear: (db) => db.exec('DELETE FROM flow_task_progress'),
    },
    flow_sources: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM flow_sources'),
      clear: (db) => db.exec('DELETE FROM flow_sources'),
    },
    purchase_returns: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM purchase_returns'),
      clear: (db) => db.exec('DELETE FROM purchase_returns'),
    },
    flow_documents: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM flow_documents'),
      clear: (db) => db.exec('DELETE FROM flow_documents'),
    },
  },
});
import type { DatabaseSync } from 'node:sqlite';
