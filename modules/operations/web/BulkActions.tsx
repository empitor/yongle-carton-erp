import { notify, type BulkPlanner } from '../../core/web/index';
import { OperationsSlot } from './slots';
import { newPurchaseFrom } from './launch';
import type { RecordRowOf } from './record-rows';
const notArchived = (row: { archived?: boolean }) => !row.archived;

export type OperationsDialog = 'stock-delivery' | 'order-sheet';
export const supplierBulk: BulkPlanner<RecordRowOf['suppliers'], OperationsDialog> = () => ({ more: [] });

/** 原材料：安排订料（每种一行）；成品：安排送货（按客户分单） */
export const stockBulk: BulkPlanner<RecordRowOf['stock_items'], OperationsDialog> = (rows, open) => {
  const live = rows.filter(notArchived),
    raw = live.filter((r) => r.kind === 'raw'),
    finished = live.filter((r) => r.kind === 'finished');
  const order = raw.length
    ? { label: '安排订料（' + raw.length + ' 种）', onClick: () => newPurchaseFrom({ stockIds: raw.map((r) => r.id) }) }
    : undefined;
  const deliver = finished.length
    ? { label: '安排送货（' + finished.length + ' 种）', onClick: () => open('stock-delivery') }
    : undefined;
  const stockIds = rows.filter((r) => r.kind === 'finished').map((r) => r.id);
  return {
    primary: order || deliver,
    secondary: order ? deliver : undefined,
    more: [],
    dialog: (d, e) => (d === 'stock-delivery' ? <OperationsSlot.DeliveryPlan stockIds={stockIds} {...e} /> : null),
  };
};

/** 采购单：导出订货单（同一家供应商合成一份） */
export const purchaseBulk: BulkPlanner<RecordRowOf['purchases'], OperationsDialog> = (rows, open) => {
  const exportable = rows.filter((r) => notArchived(r) && r.businessStatus !== '已取消');
  return {
    primary: {
      label: '导出订货单（' + rows.length + ' 张）',
      disabled: !exportable.length,
      onClick: () => {
        if (new Set(exportable.map((r) => r.supplierId)).size > 1)
          notify('只能把同一家供应商的采购单合在一份订货单里，请按供应商分开选。');
        else open('order-sheet');
      },
    },
    more: [],
    dialog: (d, e) => (d === 'order-sheet' ? <OperationsSlot.DocumentExport kind="purchase" purchaseIds={exportable.map((r) => r.id)} {...e} /> : null),
  };
};
