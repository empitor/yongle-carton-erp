import { lifecycleParts as lifecyclePartsSocket } from '../../lifecycle/web/index.js';

/*
 * 删除归档前端窗口：客户产品订单前端用插座 lifecycleParts 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 包成函数交出（不交整个值）：删除归档规则只在按需加载时装配，按名字查的 deletion-rules-loading 才认得只用了这个成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const useRecordLifecycle = (...args: Parameters<typeof lifecyclePartsSocket.useRecordLifecycle>) => lifecyclePartsSocket.useRecordLifecycle(...args);
