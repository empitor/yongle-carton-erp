import { flowForDocuments as flowForDocumentsSocket } from '../../flow/server/index.js';

/*
 * 单据流转窗口：单据导出用插座 flowForDocuments 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowForDocuments: Pick<typeof flowForDocumentsSocket, 'deliveryForExport' | 'documents'> = flowForDocumentsSocket;
