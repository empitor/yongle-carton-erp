import { flowWebForImport as flowWebForImportSocket, flowParts as flowPartsSocket } from '../../flow/web/index.js';

/*
 * 单据流转前端窗口：识别导入前端用插座 flowWebForImport、flowParts 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowWebForImport: Pick<typeof flowWebForImportSocket,
  | 'confirmPreview' | 'confirmedMessage' | 'createFlow' | 'previewFlow' | 'readFlow' | 'updateFlow'
> = flowWebForImportSocket;

export const flowParts: Pick<typeof flowPartsSocket,
  | 'CorrectionDialog' | 'FlowEditor' | 'FlowReviewDialog'
> = flowPartsSocket;
