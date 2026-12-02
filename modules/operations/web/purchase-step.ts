import { purchaseNextSteps, type PurchaseView } from '../shared/index.js';

export function nextPurchasePlan(row: PurchaseView, enabled: boolean) {
  return enabled && !row.archived ? purchaseNextSteps(row) : null;
}
