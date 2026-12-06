import { deliverableOrder } from '../shared/index.js';
import type { BulkPlanner } from '../../core/web/index';
import { SalesSlot } from './slots';
import { newOrderFrom } from './launch';
import type { RecordRowOf } from './record-rows';
const notArchived = (row: { archived?: boolean }) => !row.archived;

export type SalesDialog = 'task' | 'product-task' | 'delivery' | 'purchase';
export const customerBulk: BulkPlanner<RecordRowOf['customers'], SalesDialog> = () => ({ more: [] });

/** 订单：主操作“安排送货”（按客户分单），次要“安排生产”（同一产品合成一张任务），“安排订料”进更多 */
export const orderBulk: BulkPlanner<RecordRowOf['orders'], SalesDialog> = (rows, open) => {
  const live = rows.filter(notArchived),
    ids = rows.map((r) => r.id);
  const workable = live.filter(deliverableOrder);
  return {
    primary: { label: '安排送货（' + rows.length + ' 张）', disabled: !workable.length, onClick: () => open('delivery') },
    secondary: { label: '安排生产', disabled: !workable.length, onClick: () => open('task') },
    more: [{ label: '安排订料', disabled: !live.length, onClick: () => open('purchase') }],
    dialog: (d, e) =>
      d === 'task' ? (
        <SalesSlot.TaskPlan orderIds={ids} {...e} />
      ) : d === 'delivery' ? (
        <SalesSlot.DeliveryPlan orderIds={ids} {...e} />
      ) : d === 'purchase' ? (
        <SalesSlot.PurchaseLaunch orderIds={ids} {...e} />
      ) : null,
  };
};

/** 产品：安排生产（没有订单也能备货，每种一张任务）和新建订单（每种一行），两个并列高亮 */
export const productBulk: BulkPlanner<RecordRowOf['products'], SalesDialog> = (rows, open) => {
  const live = rows.filter(notArchived);
  return {
    primary: { label: '安排生产（' + rows.length + ' 种）', disabled: !live.length, onClick: () => open('product-task') },
    secondary: {
      label: '新建订单（' + rows.length + ' 种）',
      emphasis: true,
      disabled: !live.length,
      onClick: () => newOrderFrom({ productIds: live.map((r) => r.id) }),
    },
    more: [],
    dialog: (d, e) => (d === 'product-task' ? <SalesSlot.TaskPlan products={live} {...e} /> : null),
  };
};
