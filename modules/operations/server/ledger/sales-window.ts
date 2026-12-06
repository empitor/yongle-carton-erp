import { salesForOperations as salesForOperationsSocket } from '../../../sales/server/index.js';

/*
 * 客户产品订单窗口：采购库存用插座 salesForOperations 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const salesForOperations: Pick<typeof salesForOperationsSocket,
  | 'customerNames' | 'deletionIds' | 'fulfillmentSummary' | 'namedVersions' | 'numberedVersions'
  | 'orderIdsFor' | 'orderNumbers' | 'productIdsForCustomer' | 'productOwners' | 'records'
> = salesForOperationsSocket;
