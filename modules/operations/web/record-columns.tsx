import { displayAmount, fieldTitle, quantityString, today } from '../../core/shared/index';
import { UNPRICED_TEXT, sizeText, type PurchaseView, type StockItemView } from '../shared/index.js';
import { purchaseDisplay } from '../shared/purchase-display.js';
import { StatusChip, type CellProps, type RecordKitTypes, RecordKit } from '../../core/web/index';
import { operationsStatusTone } from './status-tone';
import { specWithoutMaterial } from './record-rows';

export const purchaseHead = (sortHead: RecordKitTypes['SortRecordHead']) => (
  <>
    {sortHead('采购单', 'first')}
    <th>供应商</th>
    <th className="col-mid">纸板</th>
    <th className="num col-low">已到 / 订货</th>
    <th className="num">{fieldTitle('amount')}</th>
    {sortHead('预计到货', 'due')}
    <th>状态</th>
    <th className="col-low">关联订单</th>
  </>
);

export const stockHead = (sortHead: RecordKitTypes['SortRecordHead']) => (
  <>
    {sortHead('库存品', 'first')}
    <th>规格</th>
    <th className="col-mid">材质 / 楞型</th>
    <th className="num">现存</th>
    <th className="num col-low" title="待送货的送货单和待入库的完工单将要用掉的数量">
      已安排
    </th>
    <th className="num">可用</th>
    <th className="num col-low" title="已订货还没到齐的数量">
      在途
    </th>
    <th>单位</th>
    <th className="col-low">备注</th>
  </>
);

export function PurchaseCells({ row, cell }: CellProps<PurchaseView>) {
  return (
    <>
      <td className="record-no">{cell.rowKey(row, row.number)}</td>
      <td className="cell-wrap">{row.supplierName}</td>
      <td className="cell-wrap col-mid" title={row.lines.map((l) => l.name).join('、')}>
        {row.lines[0]?.name}
        {row.lines.length > 1 && <span className="sub">+{row.lines.length - 1}</span>}
      </td>
      <td className="num col-low">
        {row.lines.length === 1
          ? row.lines[0].receivedQuantity + ' / ' + row.lines[0].quantity + ' ' + row.lines[0].unit
          : row.arrivalSummary
            ? row.arrivalSummary.completedLines + ' / ' + row.arrivalSummary.totalLines + ' 种到齐'
            : '—'}
      </td>
      <td className="num">{row.totalAmount === null ? UNPRICED_TEXT : displayAmount(row.totalAmount)}</td>
      <td
        className={
          row.expectedDate && row.expectedDate < today() && !['全部到货', '已取消'].includes(row.status) ? 'overdue' : ''
        }
      >
        {row.expectedDate || '待定'}
      </td>
      <td>
        <StatusChip tone={operationsStatusTone(purchaseDisplay.purchaseState(row))}>{purchaseDisplay.purchaseState(row)}</StatusChip>
        {cell.isArchived(row) && RecordKit.archivedTag}
      </td>
      <td className="col-low">{row.customerOrderNumber || '—'}</td>
    </>
  );
}

export function StockCells({ row, cell }: CellProps<StockItemView>) {
  return (
    <>
      <td className="cell-wrap stock-tree-cell">
        {cell.leading(row)}
        {cell.rowKey(row, row.name)}
        {row.kind === 'finished' && row.customerName && <span className="sub">{row.customerName}</span>}
        {cell.trailing(row)}
        {cell.isArchived(row) && RecordKit.archivedTag}
      </td>
      {/* 成品的规格说明里带着材质、楞型，旁边一栏已经写了，这里去掉不重复 */}
      <td>{specWithoutMaterial(row) || sizeText(row) || '—'}</td>
      <td className="col-mid">
        {/* 两项都没填只写一个“—”，不写“— / —” */}
        {row.material || row.flute ? (row.material || '—') + ' / ' + (row.flute || '—') : '—'}
      </td>
      <td className="num op-quantity">{row.quantity}</td>
      <td className="num col-low">{row.reservedUnits ? row.reserved : '—'}</td>
      <td className={'num' + (row.availableUnits < 0 ? ' overdue' : '')}>
        {row.availableUnits < 0 ? '-' : ''}
        {quantityString(Math.abs(row.availableUnits ?? row.balanceUnits ?? 0))}
      </td>
      <td className="num col-low">{row.onOrderUnits ? row.onOrder : '—'}</td>
      <td>{row.unit}</td>
      <td className="cell-wrap col-low m-long">{row.notes || '—'}</td>
    </>
  );
}
