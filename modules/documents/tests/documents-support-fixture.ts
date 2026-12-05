// 单据导出模块主人夹具：别的模块的测试核对导出记录、订货单和导出的关联时经这里，封装 document_exports / document_export_order_batches 的直接 SQL。
import { many, type Store } from '../../core/server/index.js';
import { rows } from '../schema/rows.js';

const exportRow = rows.document_exports.omit({ bytes: true });

/** 导出记录（document_exports）除文件内容外的全部列，按记录时间、编号；条数用 .length */
export const exportRows = (store: Store) =>
  many(
    store.db,
    exportRow,
    'SELECT ' + Object.keys(exportRow.shape).join(',') + ' FROM document_exports ORDER BY created_at,id',
  );

/** 订货单是哪次导出生成的（document_export_order_batches）：batch_id 对 export_id，订货单号另从采购库存的 batchRows 取 */
export const exportBatchLinks = (store: Store) =>
  many(store.db, rows.document_export_order_batches, 'SELECT * FROM document_export_order_batches ORDER BY batch_id');
