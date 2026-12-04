import { readRelated, supportsRelated } from './overview-api';

/** 关联记录由总览提供，供详情、排产和订料按需读取。 */
export const overviewRelated = {
  supports: supportsRelated,
  read: readRelated,
  loadOrderPlanner: () => import('../shared/order-next-step.js').then((module) => module.orderNextSteps),
};
