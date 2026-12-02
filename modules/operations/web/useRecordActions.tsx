import type { RecordStatusAction } from '../../sales/shared/index.js';
import { type ActionContext, type ListPanelProps, type RecordKitTypes, RecordKit } from '../../core/web/index';
import { changePurchaseStatus } from './purchase-api';
import { nextPurchasePlan } from './purchase-step';
import { purchaseActions, stockActions, supplierActions } from './record-action-lists';
import type { RecordRowOf } from './record-rows';

type Entity = keyof RecordRowOf;
const none: RecordKitTypes['ActionLists'] = { steps: [], extra: [], danger: [], leadEdit: true };
const builders: { [E in Entity]: (context: ActionContext<RecordRowOf[E], RecordStatusAction>, live: boolean) => RecordKitTypes['ActionLists'] } = {
  purchases: (c, live) => live ? purchaseActions(c) : none,
  suppliers: (c, live) => live ? supplierActions(c) : none,
  stock_items: stockActions,
};

export function useRecordActions<E extends Entity>(entity: E, props: ListPanelProps<RecordRowOf[E]>) {
  const { row, canEdit, archived } = props;
  const { data, error } = RecordKit.useRelatedRecord(entity, row);
  const plan = entity === 'purchases' && 'arrivalProgress' in row ? nextPurchasePlan(row, canEdit && !archived) : null;
  const actions = RecordKit.useBusinessRecordActions({ ...props, plan, build: builders[entity],
    change: entity === 'purchases' ? changePurchaseStatus : undefined });
  return { ...actions, related: { data, plan, error: actions.error || error, canEdit } };
}
