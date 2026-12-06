import type { salesRegistry as salesRegistrySocket } from '../../../sales/server/index.js';

/*
 * 客户产品订单登记口子窗口：采购库存用插座 salesRegistry 的形状只经这个文件；登记（salesRegistry.registerOperations）
 * 由 ../sales-hooks.ts 直接调，不经这里。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
/** 采购库存登记给客户产品订单的东西（sales-hooks.ts 登记；订单的订料进度照它的形状算） */
export type SalesRegistration = Parameters<typeof salesRegistrySocket.registerOperations>[0];
