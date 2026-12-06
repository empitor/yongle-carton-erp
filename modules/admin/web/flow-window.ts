import { flowWebForAdmin as flowWebForAdminSocket } from '../../flow/web/index.js';
import { flowParts as flowPartsSocket } from '../../flow/web/index.js';

/*
 * 单据流转前端窗口：数据管理前端用插座 flowWebForAdmin 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowWebForAdmin: Pick<typeof flowWebForAdminSocket,
  | 'correctLabel' | 'flowStates' | 'infoSavedMessage' | 'isCorrectable' | 'pendingLabels' | 'references'
  | 'storedFlowStatusName'
> & {
  deliverySites: Pick<(typeof flowWebForAdminSocket)['deliverySites'], 'changeCustomer'>;
} = flowWebForAdminSocket;

export const flowParts: Pick<typeof flowPartsSocket, 'CorrectionDialog' | 'DocumentInfoDialog'> = flowPartsSocket;
