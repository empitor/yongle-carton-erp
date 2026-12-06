import { fieldRegistry } from '../../core/shared/index.js';
import { salesTaxRead } from '../shared/index.js';
import type { ComponentProps } from 'react';
import { Facts, Hint, Section, RecordKit } from '../../core/web/index';
import { useBusinessRevision, useLoad, useSlots } from '../../core/web/index';
import OrderLinesView, { ORDER_LINES_TITLE } from './OrderLinesView';
import { useProductFamily } from './useProductFamily';
import { orderAmount, type RecordRowOf } from './record-rows';
import { SalesSlot } from './slots';
import type { SalesSlots } from './sockets/sales-slots';

type OrderRow = RecordRowOf['orders'];

/**
 * 来源：这张订单是从哪几条收件建的（收件箱经插槽里的服务接口给，点了打开那条收件）。
 * 不是从收件来的不显示；没读到说一句原因。
 */
function InboxSources({ orderId }: { orderId: number }) {
  const inbox = useSlots().inbox;
  const [revision] = useBusinessRevision();
  const sources = useLoad(
    inbox ? String(orderId) : null,
    async (id) => (inbox ? inbox.orderSources(Number(id)) : []),
    revision,
  );
  if (sources.error)
    return (
      <Section title="来源">
        <Hint tone="warning">没读到这张订单的来源收件：{sources.error}</Hint>
      </Section>
    );
  const found = sources.data ?? [];
  if (!found.length) return null;
  return (
    <Section title="来源">
      <Facts
        items={found.map((s, i) => ({
          label: found.length > 1 ? '收件箱 ' + (i + 1) : '收件箱',
          value: <a href={s.href}>{s.text}</a>,
          wide: true,
        }))}
      />
    </Section>
  );
}

/** 订单详情正文：下一步、提示 → 明细和进度 → 基本信息 → 来源（从收件建的） → 关联单据。 */
export default function OrderDetail({ row, related }: { row: OrderRow; related: ComponentProps<SalesSlots['RelatedBusiness']>['related'] }) {
  RecordKit.useRecordContext('orders', row.id, row.number);
  const family = useProductFamily();
  return (
    <SalesSlot.RelatedBusiness entity="orders" row={row} related={related}>
      {(hint) => (
      <div
        className="sales-order-detail"
        data-agent-module="orders"
        data-agent-record={row.id}
        data-agent-label={row.number}
      >
        {hint && <Hint tone="warning">{hint}</Hint>}
        <Section
          title={ORDER_LINES_TITLE}
          extra={<span className="sales-section-sum">合计 ¥{orderAmount(row)}</span>}
        >
          <OrderLinesView
            row={row}
            progress={new Map((related?.plan?.lines || []).map((l) => [l.id, l]))}
            family={family}
          />
        </Section>
        <Section title="基本信息">
          <Facts
            items={[
              { label: '客户', value: row.customerName },
              { label: '客户采购单号', value: row.externalPurchaseOrder },
              { label: fieldRegistry.label('orderDate'), value: row.orderDate },
              { label: '交货日期', value: row.deliveryDate },
              {
                label: '金额',
                value:
                  orderAmount(row) +
                  (row.currency && row.currency !== 'CNY' ? ' ' + row.currency : ' 元'),
              },
              {
                label: '税费',
                value: salesTaxRead.orderTaxText(row),
              },
              { label: '供应方', value: row.supplierName, hidden: !row.supplierName },
              { label: '合同条件', value: row.terms, wide: true, hidden: !row.terms },
              { label: '备注', value: row.notes, wide: true },
            ]}
          />
        </Section>
        <InboxSources orderId={row.id} />
      </div>
      )}
    </SalesSlot.RelatedBusiness>
  );
}
