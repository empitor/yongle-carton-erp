import { salesRegistry as salesRegistrySocket } from '../../sales/server/index.js';

/*
 * 客户产品订单登记口子窗口：单据流转用插座 salesRegistry 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 登记（登记口子 salesRegistry.registerFlow）由 ../server/sales-hooks.ts 直接调，不经这里。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const salesRegistry: Pick<typeof salesRegistrySocket, 'siteOwners'> = salesRegistrySocket;
/** 单据流转登记给客户产品订单的东西（sales-hooks.ts 登记；改订单前的核对 orderEditGuard 照它的形状写） */
export type SalesRegistration = Parameters<typeof salesRegistrySocket.registerFlow>[0];
