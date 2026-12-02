import type { ReactNode } from 'react';
import { purchaseDisplay } from '../shared/purchase-display.js';
import { specLine, type StockItemView } from '../shared/index.js';
import { ActionBar, DetailPanel, FormMessage, StatusChip, type ListPanelProps, RecordKit } from '../../core/web/index';
import { useRecordActions } from './useRecordActions';
import { operationsStatusTone } from './status-tone';
import { purchasingDetails } from './PurchasingDetails';
import { specParts, type RecordRowOf } from './record-rows';

const join = (parts: unknown[]) => parts.filter(Boolean).join(' · ') || undefined;

const inSpec = (row: { specification?: string | null }, value: unknown) => {
  const text = String(value ?? '').trim();
  return !!text && specParts(row).includes(text);
};
/** 库存品的那一行：成品先带出所属客户名；规格说明里已经写了材质、楞型的不再接一遍；“现存 1050 只”整段不断行 */
function stockSubtitle(row: StockItemView): ReactNode {
  const spec = specLine({
      ...row,
      material: inSpec(row, row.material) ? null : row.material,
      flute: inSpec(row, row.flute) ? null : row.flute,
    }),
    head = join([row.kind === 'finished' ? row.customerName : undefined, spec]),
    stock = ['现存', row.quantity, row.unit].filter((v) => v != null && v !== '').join(' ');
  return (
    <>
      {head && head + ' · '}
      <span className="nowrap">{stock}</span>
    </>
  );
}

/** 每种记录在详情头部怎么写：类型（库存品分原材料、成品）、编号下面那一行上下文、状态文字（没有就是空） */
type Header<R> = { kicker: (row: R) => string; subtitle: (row: R) => ReactNode; status: (row: R) => string };
// 进度在正文里只出现一次，这里不再画进度链
const headers: { [E in keyof RecordRowOf]: Header<RecordRowOf[E]> } = {
  suppliers: { kicker: () => '供应商', subtitle: (row) => join([row.contact, row.phone]), status: () => '' },
  purchases: {
    kicker: () => '采购单',
    subtitle: (row) => join([row.supplierName, row.expectedDate && '预计到货 ' + row.expectedDate]),
    status: (row) => purchaseDisplay.purchaseState(row),
  },
  stock_items: { kicker: (row) => (row.kind === 'raw' ? '原材料' : '成品'), subtitle: stockSubtitle, status: () => '' },
};


function status(text: string, archived: boolean) {
  if (text)
    return (
      <StatusChip tone={operationsStatusTone(text)}>
        {archived ? '已归档 · ' : ''}
        {text}
      </StatusChip>
    );
  if (!archived) return undefined;
  return <StatusChip tone="warning">已归档</StatusChip>;
}

export default function RecordPanel<E extends keyof RecordRowOf>({ entity, ...props }: ListPanelProps<RecordRowOf[E]> & { entity: E }) {
  const { row, archived, close, previous, next } = props;
  const header = headers[entity];
  const actions = useRecordActions(entity, props);
  return (
    <DetailPanel kicker={header.kicker(row)} title={RecordKit.recordLabel(row)} subtitle={header.subtitle(row)}
      status={status(header.status(row), archived)}
      actions={<ActionBar primary={actions.primary} secondary={actions.secondary} more={actions.more} />}
      close={close} previous={previous} next={next}
    >
      {actions.related.error && entity !== 'purchases' && <FormMessage>{actions.related.error}</FormMessage>}
      {purchasingDetails(entity, row, { correctReceipt: props.correctReceipt, related: actions.related })}
      {actions.dialogs}
    </DetailPanel>
  );
}
