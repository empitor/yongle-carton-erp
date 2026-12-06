/**
 * 插座 orderBatchSchema：采购库存交给单据导出的升级步骤（第 27 步）：订货单原来存的导出关联交给单据导出回填，再删掉那一列。
 * 实现（schema/batch-export-upgrade.ts）标注这个类型；验收测试在 modules/operations/tests/sockets/。
 */
import type { DatabaseSync } from 'node:sqlite';

export type OrderBatchSchema = {
  /** 订货单表里还存着导出关联的：订货单编号（大整数）、导出记录编号 */
  exportLinksV27: (db: DatabaseSync) => { batchId: bigint; exportId: string }[];
  /** 删掉订货单表的导出关联列和它的索引 */
  removeExportColumnV27: (db: DatabaseSync) => void;
};
