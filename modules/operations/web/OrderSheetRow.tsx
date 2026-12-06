import type { ReactNode } from 'react';
import { priceText } from '../shared/index.js';
import { quantityString } from '../../core/shared/index';
import BatchSchedule from './BatchSchedule';
import type { ScheduleDraft, SheetRow } from './sockets/operations-web-for-documents';

/**
 * 订货单的一行纸板：名称、规格、订购数量，右下角一句小字（导出窗写单价，采购单详情写已到多少），
 * 下面是分批到货安排。导出订货单窗口和采购单详情的“订货单”一节共用。
 */
export default function OrderSheetRow({
  row: r,
  note,
  value,
  disabled,
  onChange,
}: {
  row: SheetRow;
  note?: ReactNode;
  value: ScheduleDraft[];
  disabled: boolean;
  onChange: (v: ScheduleDraft[]) => void;
}) {
  return (
    <div className="ob-row">
      <div className="ob-row-head">
        <div>
          <strong>{r.name}</strong>
          <small>{r.specification}</small>
        </div>
        <div className="ob-row-qty">
          <strong>
            {quantityString(r.orderedUnits)} {r.unit}
          </strong>
          <small>{note ?? priceText(r.unitPrice, r.priceBasis, r.unit)}</small>
        </div>
      </div>
      <BatchSchedule
        name={r.name}
        unit={r.unit}
        orderedUnits={r.orderedUnits}
        value={value}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
