import { pageParams } from '../../core/shared/index';
import { type BusinessRecordProps, type RecordListDefinition, RecordKit } from '../../core/web/index';
import { salesParts } from '../../sales/web/index';
import { lifecycleParts } from '../../lifecycle/web/index';
import { purchaseBulk, stockBulk, supplierBulk, type OperationsDialog } from './BulkActions';
import { purchaseHead, stockHead, PurchaseCells, StockCells } from './record-columns';
import RecordPanel from './RecordPanel';
import { readPurchase, readStockItem } from './record-api';
import type { RecordRowOf } from './record-rows';
import { OperationsSlot } from './slots';

/** 列表里开的窗：修改历史、永久删除，采购单详情里更正到货单 */
const dialogs = { history: OperationsSlot.RecordContext, remove: OperationsSlot.DeleteRecords, correct: OperationsSlot.ArrivalCorrection };

type Entity = keyof RecordRowOf;
const definitions: { [K in Entity]: RecordListDefinition<RecordRowOf[K], OperationsDialog> } = {
  purchases: { noun: '采购单', unit: '张', read: readPurchase, routeId: (hash) => pageParams('purchases', hash).record,
    dueDate: (row) => row.expectedDate,
    refreshDetail: true, head: purchaseHead, cells: PurchaseCells, panel: (props) => <RecordPanel entity="purchases" {...props} />, bulk: purchaseBulk },
  suppliers: { noun: '供应商', unit: '家', read: () => Promise.reject(new Error('供应商没有按一条读的地址。')),
    head: (sort) => RecordKit.partyHead(sort, '供应商'), cells: RecordKit.PartyCells, panel: (props) => <RecordPanel entity="suppliers" {...props} />, bulk: supplierBulk },
  stock_items: { noun: '库存品', unit: '种', read: readStockItem, routeId: (hash) => pageParams('warehouse', hash).record,
    head: stockHead, cells: StockCells, panel: (props) => <RecordPanel entity="stock_items" {...props} />, bulk: stockBulk },
};

export default function OperationRecords<K extends Entity>({ entity, ...props }: BusinessRecordProps<RecordRowOf[K]> & { entity: K }) {
  function useFamily(rows: RecordRowOf[K][], sorted: RecordRowOf[K][]) {
    return salesParts.useRecordFamily(entity, rows, sorted);
  }
  return <RecordKit.BusinessRecords {...props} entity={entity} definition={definitions[entity]} dialogs={dialogs} useFamily={useFamily} useLifecycle={lifecycleParts.useRecordLifecycle} />;
}
