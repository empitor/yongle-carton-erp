import { salesForOverview as salesForOverviewSocket } from '../../sales/server/index.js';

/*
 * 客户产品订单窗口：业务总览用插座 salesForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const salesForOverview: Pick<typeof salesForOverviewSocket,
  | 'listFields' | 'openOrderCounts' | 'orderIdsFor' | 'periodOrders' | 'productMarks' | 'records'
  | 'todayOrderIds' | 'trackOrders'
> = salesForOverviewSocket;
