import { orderStatusRules, productIncomplete, type RecordStatusAction, type Order, type Product } from '../shared/index.js';
import type { ActionContext, BusinessSlotTypes, RecordAction, RecordKitTypes } from '../../core/web/index';
import { newOrderFrom } from './launch';
import { orderStepDialog } from './order-step';

type RecordStep = BusinessSlotTypes['RecordStep'];

/** 订单下一步的按钮文字：几个都要登记完工、打开送货单时带上是哪一张 */
const orderStepLabel = (s: RecordStep, n: number) => {
  const labels: Partial<Record<RecordStep['kind'], string>> = {
    confirm: '确认订单',
    delivery: '安排送货',
    schedule: '安排生产',
    purchase: '安排订料',
    complete: n > 1 ? '登记完工 ' + s.title.replace(/^登记完工 /, '') : '登记完工',
    confirm_delivery: '打开送货单' + (n > 1 ? ' ' + s.title.replace(/^送货 /, '').replace(/ 待送货$/, '') : ''),
  };
  return labels[s.kind] || s.label || s.title;
};

/** 订单的动作只看这几项 */
type OrderRow = Pick<Order, 'id' | 'number' | 'status'>;

export function orderActions(c: ActionContext<OrderRow, RecordStatusAction>): RecordKitTypes['ActionLists'] {
  const { row, working } = c;
  const run = (s: RecordStep) => {
    if (s.kind === 'confirm') c.saveStatus('confirm', '订单 ' + row.number + ' 已确认。');
    else c.setDialog(orderStepDialog(row.id, s));
  };
  const list = c.plan?.steps || [];
  const seen = new Set<string>();
  const steps: RecordAction[] = [];
  for (const s of list) {
    // 几个产品都要排产、要送货时，一个“安排生产”“安排送货”窗口一起排
    if (['schedule', 'delivery'].includes(s.kind)) {
      if (seen.has(s.kind)) continue;
      seen.add(s.kind);
    }
    const n = list.filter((x) => x.kind === s.kind).length;
    steps.push({ label: orderStepLabel(s, n), disabled: working, onClick: () => run(s) });
  }
  const extra: RecordAction[] = [];
  const allowed = (action: RecordStatusAction) => orderStatusRules[action].from.includes(row.status);
  if (allowed('revert'))
    extra.push({ label: '退回待确认', disabled: working, onClick: () => c.saveStatus('revert', '订单 ' + row.number + ' 已退回待确认。') });
  if (allowed('reinstate'))
    extra.push({ label: '恢复为待确认', disabled: working, onClick: () => c.saveStatus('reinstate', '订单 ' + row.number + ' 已恢复为待确认。') });
  const danger: RecordAction[] = [];
  if (allowed('cancel'))
    danger.push({
      label: '取消订单',
      danger: true,
      disabled: working,
      onClick: () =>
        c.ask(
          '取消订单 ' + row.number,
          '取消后这张订单不再安排生产和送货；以后可以在“更多”里恢复为待确认。',
          '取消订单',
          '订单 ' + row.number + ' 已取消。',
        ),
    });
  return { steps, extra, danger, leadEdit: true };
}

/** 产品：“安排生产”是主操作，“新建订单”同样高亮；资料不全的主按钮是“补全资料” */
export function productActions(c: ActionContext<Product, RecordStatusAction>): RecordKitTypes['ActionLists'] {
  const { row } = c;
  // 看到某个产品库存少了，没有订单也能先排生产备货；和“新建订单”并列高亮
  const produce = { label: '安排生产', onClick: () => c.setDialog({ type: 'task', products: [row] }) };
  const order = {
    label: '新建订单',
    emphasis: true,
    onClick: () => newOrderFrom({ customerId: row.customerId ?? undefined, productIds: [row.id] }),
  };
  return productIncomplete(row)
    ? { steps: [{ label: '补全资料', onClick: c.onEdit }, produce, { ...order, emphasis: false }], extra: [], danger: [], leadEdit: false }
    : { steps: [produce, order], extra: [], danger: [], leadEdit: true };
}

export const customerActions = (c: ActionContext<{ id: number }, RecordStatusAction>): RecordKitTypes['ActionLists'] => ({
  steps: [{ label: '新建订单', onClick: () => newOrderFrom({ customerId: c.row.id }) }],
  extra: [],
  danger: [],
  leadEdit: true,
});
