import { salesWebForOverview as salesWebForOverviewSocket } from '../../sales/web/index.js';

/*
 * 客户产品订单前端窗口：业务总览前端用插座 salesWebForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const salesWebForOverview: Pick<typeof salesWebForOverviewSocket,
  | 'MarkCards' | 'changeOrderStatus' | 'loadPendingConfirm' | 'orderStepDialog' | 'readListFilters'
  | 'statusTone'
> = salesWebForOverviewSocket;
