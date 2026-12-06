import type { RecordStatusAction } from '../shared/index.js';
import { type ActionContext, type ListPanelProps, type RecordKitTypes, RecordKit, useLoad } from '../../core/web/index';
import { changeOrderStatus } from './record-api';
import { customerActions, orderActions, productActions } from './record-action-lists';
import type { RecordRowOf } from './record-rows';
import { SalesSlot, useSalesRelated } from './slots';
import type { OrderPlan, SalesRecordDialog } from './sockets/sales-slots';

type Entity = keyof RecordRowOf;
const none: RecordKitTypes['ActionLists'] = { steps: [], extra: [], danger: [], leadEdit: true };
type Context<R> = ActionContext<R, RecordStatusAction, OrderPlan, SalesRecordDialog>;
const builders: { [E in Entity]: (context: Context<RecordRowOf[E]>, live: boolean) => RecordKitTypes['ActionLists'] } = {
  orders: (c, live) => live ? orderActions(c) : none,
  products: (c, live) => live ? productActions(c) : none,
  customers: (c, live) => live ? customerActions(c) : none,
};

const isOrder = (row: RecordRowOf[Entity]): row is RecordRowOf['orders'] => 'lines' in row;

export function useRecordActions<E extends Entity>(entity: E, props: ListPanelProps<RecordRowOf[E]>) {
  const { row, canEdit, archived } = props;
  const related = useSalesRelated();
  const { data, error } = RecordKit.useRelatedRecord(related, entity, row);
  const order = canEdit && !archived && !row.archived && entity === 'orders' && isOrder(row) ? row : null;
  const loadPlanner = related?.loadOrderPlanner;
  const planner = useLoad(order && loadPlanner ? 'order-plan' : null, async () => loadPlanner?.());
  const plan = order && (order.status === '待确认' || data) ? planner.data?.(order, data) ?? null : null;
  const actions = RecordKit.useBusinessRecordActions({ ...props, plan, build: builders[entity], dialogView: SalesSlot.RecordDialog,
    change: entity === 'orders' ? changeOrderStatus : undefined, secondaryCount: entity === 'products' ? 3 : 1 });
  return { ...actions, related: { data, plan, error: actions.error || error || (order ? planner.error : ''), canEdit } };
}
