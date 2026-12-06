/** 发货进度的三种说法（订单整体、每行明细都用） */
export const shippingProgresses = ['未发货', '部分发货', '已发完'] as const;
export type ShippingProgress = (typeof shippingProgresses)[number];
// 每行和整单的进度怎么算（lineShippingProgress、fulfillmentSummary）在 modules/sales/server/tracked-orders.ts，只在服务端算。
