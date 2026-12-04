import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { many } from '../../core/server/index.js';

const v27ExportLink = z.object({ batchId: z.coerce.bigint(), exportId: z.string() });

export const orderBatchSchema = {
  /** 第 27 步交给单据导出回填的旧关联。 */
  exportLinksV27(db: DatabaseSync) {
    return many(db, v27ExportLink,
      'SELECT CAST(id AS TEXT) AS batchId,export_id AS exportId FROM order_batches WHERE export_id IS NOT NULL');
  },
  removeExportColumnV27(db: DatabaseSync) {
    db.exec(`DROP INDEX order_batches_export;
      ALTER TABLE order_batches DROP COLUMN export_id;`);
  },
};
