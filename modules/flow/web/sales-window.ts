import { salesCatalogReads as salesCatalogReadsSocket } from '../../sales/web/index.js';
import { salesParts as salesPartsSocket } from '../../sales/web/index.js';

/*
 * 客户产品订单前端窗口：单据流转前端用插座 salesCatalogReads 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const salesCatalogReads: Pick<typeof salesCatalogReadsSocket, 'catalog' | 'findOrders' | 'readOrder'>
  = salesCatalogReadsSocket;

export const salesParts: Pick<typeof salesPartsSocket, 'ProductMarks'> = salesPartsSocket;
