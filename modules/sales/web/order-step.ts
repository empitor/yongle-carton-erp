import type { BusinessSlotTypes } from '../../core/web/index';

/** 订单“下一步”用哪个窗口打开：订单详情和今日页同一套，几个产品要排产、要送货时一个窗口一起排。 */
export function orderStepDialog(
  orderId: number,
  step: Pick<BusinessSlotTypes['RecordStep'], 'kind' | 'params'>,
): BusinessSlotTypes['RecordDialog'] | null {
  if (step.kind === 'delivery') return { type: 'delivery', orderIds: [orderId] };
  if (step.kind === 'schedule') return { type: 'task', orderIds: [orderId] };
  if (step.kind === 'purchase')
    return {
      type: 'purchase',
      orderId: Number(step.params?.order || orderId),
      productIds: (step.params?.products || '')
        .split(',')
        .map(Number)
        .filter((id) => id > 0),
    };
  if (step.kind === 'complete') return { type: 'flow', mode: 'production', params: step.params || {} };
  if (step.kind === 'confirm_delivery') return { type: 'flow', mode: 'delivery', params: step.params || {} };
  return null;
}
