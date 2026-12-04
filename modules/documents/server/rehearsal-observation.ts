import { registries } from '../../core/server/index.js';

// 关联行随订货单显示，内部来源编号不单列进卡片。
registries.rehearsalTables.register('单据导出', {
  tables: {
    document_export_order_batches: (r) => ({ kind: 'record', module: 'order_batch', id: r.batch_id }),
  },
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER card_document_export_order_batches_I AFTER INSERT ON main.document_export_order_batches
      BEGIN SELECT card_log('document_export_order_batches',NULL,json_object('batch_id',NEW.batch_id)); END;
      CREATE TEMP TRIGGER card_document_export_order_batches_U AFTER UPDATE ON main.document_export_order_batches
      BEGIN SELECT card_log('document_export_order_batches',json_object('batch_id',OLD.batch_id),json_object('batch_id',NEW.batch_id)); END;
      CREATE TEMP TRIGGER card_document_export_order_batches_D AFTER DELETE ON main.document_export_order_batches
      BEGIN SELECT card_log('document_export_order_batches',json_object('batch_id',OLD.batch_id),NULL); END;
    `);
  },
});
