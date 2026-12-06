// 单据导出的表在删除、初始化时怎么处理（登记接口见 modules/core/server/records/deletion-rules.ts）。由本模块的 index.ts 引入。
// 导出记录（document_exports）的 record_id 没有外键：采购单、送货单被删以后导出记录照旧留着，所以不登记删除规则，
// 只在初始化（清空业务数据）时清。单据模板设置（document_template_settings）不登记，初始化后保留。
import type { DatabaseSync } from 'node:sqlite';
import { count, deletionOps, many, registerReset, registerTableDeletion } from '../../core/server/index.js';
import { operationsForDocuments } from '../../operations/server/index.js';
import { linkOrderBatchExport } from './export-records.js';

function removeOrderBatchExport(db: DatabaseSync, batchId: number) {
  db.prepare('DELETE FROM document_export_order_batches WHERE batch_id=?').run(batchId);
}

operationsForDocuments.registerBatchExports({
  link: linkOrderBatchExport,
  remove: (store, batchId) => removeOrderBatchExport(store.db, batchId),
});

registerTableDeletion({
  module: '单据导出',
  tables: {
    document_export_order_batches: {
      internal: true,
      readForPlan: (db) => many(
        db, deletionOps.rowSchema, 'SELECT rowid AS __rowid,batch_id,export_id FROM document_export_order_batches',
      ),
      remove: removeOrderBatchExport,
    },
  },
});

registerReset({
  module: '单据导出',
  // 先清引用批次的关联，再由采购库存（40）清批次。
  priority: 35,
  tables: {
    document_export_order_batches: {
      internal: true,
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM document_export_order_batches'),
      clear: (db) => db.exec('DELETE FROM document_export_order_batches'),
    },
  },
});

registerReset({
  module: '单据导出',
  // 清完订货批次的来源关联后再清导出记录。
  priority: 45,
  tables: {
    document_exports: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM document_exports'),
      clear: (db) => db.exec('DELETE FROM document_exports'),
    },
  },
});
