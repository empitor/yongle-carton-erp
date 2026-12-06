import { AppError, type Store } from '../../../core/server/index.js';
import { salesForFlow } from '../../../sales/server/index.js';
import { flowStatus, type FlowDocView } from '../../shared/index.js';
import { type Customer } from '../../../sales/shared/index.js';
import type { DeliveryLine } from '../documents/base.js';
import { get } from '../documents/read.js';
import { exportLine } from '../rules/delivery-line-facts.js';

type DeliveryExport = { record: FlowDocView<'delivery'>; customer: Customer | undefined; lines: DeliveryLine[] };

export function deliveryForExport(store: Store, id: number): DeliveryExport {
  const record = get(store, id);
  if (record.kind !== 'delivery') throw new AppError('请选择送货记录。');
  if (record.status === flowStatus.cancelled || record.status === flowStatus.reversed)
    throw new AppError('取消或冲销的送货单不能导出为有效送货单。', 409);
  const records = salesForFlow.records(store);
  const customer = records.customer(record.customerId, true);
  const orders = new Map(records.ordersByIds(record.lines.map((l) => l.orderId), true).map((o) => [o.id, o]));
  const targets = record.lines.map((l) => {
    const order = orders.get(l.orderId);
    return { order, line: order?.lines.find((ol) => ol.id === l.orderLineId) };
  });
  const productIds = record.status === flowStatus.draft ? targets.flatMap(({ line }) => line ? [line.productId] : []) : [];
  const products = new Map(records.products(true, [...new Set(productIds)]).map((p) => [p.id, p]));
  const lines = record.lines.map((l, i) => {
    const target = targets[i];
    return exportLine(l, target, target.line && products.get(target.line.productId));
  });
  return { record, customer, lines };
}
