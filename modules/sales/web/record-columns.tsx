import { fieldTitle, finishedUnit, today } from '../../core/shared/index';
import { deliverableOrder, orderDisplayStatus, productIncomplete, type TrackedOrder } from '../shared/index.js';
import { StatusChip, type CellProps, type RecordKitTypes, RecordKit } from '../../core/web/index';
import Chain from './Chain';
import { productSize } from './PartyProductDetails';
import { productPrice } from '../shared/product-details.js';
import { salesStatusTone } from './status-tone';
import { orderAmount, type RecordRowOf } from './record-rows';

export const orderHead = (sortHead: RecordKitTypes['SortRecordHead']) => (
  <>
    {sortHead('单号', 'first')}
    <th>客户</th>
    <th className="col-mid">产品</th>
    <th className="num col-low">数量</th>
    <th className="num">{fieldTitle('amount')}</th>
    {sortHead('交期', 'due')}
    <th>状态</th>
    <th className="col-low">进度</th>
  </>
);

export const productHead = (sortHead: RecordKitTypes['SortRecordHead']) => (
  <>
    {sortHead('产品', 'first')}
    <th>客户</th>
    <th>尺寸</th>
    <th>材质 / 楞型</th>
    <th className="col-low">加工要求</th>
    <th className="num">{fieldTitle('priceExact')}</th>
  </>
);

/** 订单各单位的合计数量（产品只有“只”，按单位分开写是为了不把不同单位加在一起） */
function unitTotals(lines: TrackedOrder['lines']) {
  const groups = new Map<string, number>();
  for (const l of lines) groups.set(finishedUnit(l.unit), (groups.get(finishedUnit(l.unit)) || 0) + l.quantity);
  return [...groups];
}

export function OrderCells({ row, cell }: CellProps<TrackedOrder>) {
  return (
    <>
      <td className="record-no">{cell.rowKey(row, row.number)}</td>
      <td className="cell-wrap">{row.customerName}</td>
      <td className="cell-wrap col-mid" title={row.lines.map((l) => l.productName).join('、')}>
        {row.lines[0]?.productName}
        {row.lines.length > 1 && <span className="sub">+{row.lines.length - 1}</span>}
      </td>
      <td className="num col-low">
        {unitTotals(row.lines).map(([unit, quantity]) => (
          <span className="order-unit-total" key={unit}>
            {quantity.toLocaleString('zh-CN')} <small>{unit}</small>
          </span>
        ))}
      </td>
      <td className="num">{orderAmount(row)}</td>
      <td className={row.deliveryDate < today() && deliverableOrder(row) ? 'overdue' : ''}>
        {row.deliveryDate}
      </td>
      <td>
        <StatusChip tone={salesStatusTone(orderDisplayStatus(row))}>{orderDisplayStatus(row)}</StatusChip>
        {cell.isArchived(row) && RecordKit.archivedTag}
      </td>
      <td className="col-low">
        <Chain order={row} />
      </td>
    </>
  );
}

export function ProductCells({ row, cell }: CellProps<RecordRowOf['products']>) {
  return (
    <>
      <td className="cell-wrap record-tree-cell">
        {cell.leading(row)}
        {cell.rowKey(row, row.name)}
        {cell.trailing(row)}
        {cell.isArchived(row) ? RecordKit.archivedTag : productIncomplete(row) && <span className="record-state">资料不全</span>}
      </td>
      <td className="cell-wrap">
        {row.customerName ||
          (row.orderedCustomers?.length ? (
            <span className="sub" title={'历史上给 ' + row.orderedCustomers.join('、') + ' 下过单'}>
              没定客户（{row.orderedCustomers.join('、')}）
            </span>
          ) : (
            '—'
          ))}
      </td>
      <td>{productSize(row) || '—'}</td>
      <td>
        {row.material || '—'} / {row.flute || '—'}
      </td>
      <td className="cell-wrap col-low m-long">{row.requirements || '—'}</td>
      <td className="num">{productPrice(row) || '—'}</td>
    </>
  );
}
