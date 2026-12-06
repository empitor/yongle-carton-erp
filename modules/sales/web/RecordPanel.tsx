import { lazy, Suspense, type ComponentProps, type ReactNode } from 'react';
import { orderDisplayStatus, productIncomplete } from '../shared/index.js';
import { ActionBar, DetailPanel, FormMessage, StatusChip, type ListPanelProps, RecordKit } from '../../core/web/index';
import type { SalesSlots } from './sockets/sales-slots';
import { useRecordActions } from './useRecordActions';
import { salesStatusTone } from './status-tone';
import { CustomerDetail, ProductDetail, productSize } from './PartyProductDetails';
import { orderAmount, type RecordRowOf } from './record-rows';

const join = (parts: unknown[]) => parts.filter(Boolean).join(' · ') || undefined;

/** 每种记录在详情头部怎么写：类型（库存品分原材料、成品）、编号下面那一行上下文、状态文字（没有就是空） */
type Header<R> = { kicker: (row: R) => string; subtitle: (row: R) => ReactNode; status: (row: R) => string };
// 进度在正文里只出现一次，这里不再画进度链
const headers: { [E in keyof RecordRowOf]: Header<RecordRowOf[E]> } = {
  orders: {
    kicker: () => '订单',
    subtitle: (row) => join([row.customerName, '交期 ' + row.deliveryDate, '¥' + orderAmount(row)]),
    status: (row) => orderDisplayStatus(row),
  },
  customers: { kicker: () => '客户', subtitle: (row) => join([row.contact, row.phone]), status: () => '' },
  products: {
    kicker: () => '产品',
    subtitle: (row) => join([row.customerName, productSize(row), row.material, row.flute]),
    status: (row) => (productIncomplete(row) ? '资料不全' : ''),
  },
};

function status(text: string, archived: boolean) {
  if (text)
    return (
      <StatusChip tone={text === '资料不全' ? 'warning' : salesStatusTone(text)}>
        {archived ? '已归档 · ' : ''}
        {text}
      </StatusChip>
    );
  if (!archived) return undefined;
  return <StatusChip tone="warning">已归档</StatusChip>;
}

const OrderDetail = lazy(() => import('./OrderDetail'));
type Related = ComponentProps<SalesSlots['RelatedBusiness']>['related'];
const bodies: { [E in keyof RecordRowOf]: (row: RecordRowOf[E], related: Related) => ReactNode } = {
  orders: (row, related) => (
    <Suspense fallback={<p role="status">正在打开订单…</p>}>
      <OrderDetail row={row} related={related} />
    </Suspense>
  ),
  customers: (row) => <CustomerDetail row={row} />,
  products: (row) => <ProductDetail row={row} />,
};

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
      {actions.related.error && entity !== 'orders' && <FormMessage>{actions.related.error}</FormMessage>}
      {bodies[entity](row, actions.related)}
      {actions.dialogs}
    </DetailPanel>
  );
}
