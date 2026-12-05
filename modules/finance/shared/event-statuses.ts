/**
 * 挡结账的财务事件状态（只定义这一处）：结账检查按这个顺序逐项数（modules/finance/server/reports/closing-check.ts），
 * 结账页逐项列、按项带到业务单据页筛选（page-routes.ts 的 status 参数）。
 * 单放一份小文件：page-routes.ts 在首屏，引 finance.ts 会把整份带进首屏包。
 */
export const outstandingEventStatuses = [
  'info_pending',
  'ready',
  'difference',
  'awaiting_allocation_reversal',
  'cost_pending',
  'waiting_invoice',
  'source_deleted',
] as const;
export type OutstandingEventStatus = (typeof outstandingEventStatuses)[number];
