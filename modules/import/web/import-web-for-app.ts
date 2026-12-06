// 识别导入给装配的：插槽 aiFiles、workspaceFiles、linePrice（装配 src/slots.ts 填），和安卓 App 分享进来的文件
import { receiveAppShare, useAppShareAccount } from './app-share';
import { fileStatus } from './fileStatus';
import { linePrice } from './line-price';
import type { ImportWebForApp } from './sockets/import-web-for-app';
import { changeWorkspaceFiles, readImports } from './workspace-api';

/** 这份文件还要不要人处理：订单导入了、到货入库了，就算办完 */
function importStillOpen(w: { imported?: unknown; mode?: string; arrivalStatus?: string }) {
  if (w.imported) return false;
  if (w.mode === 'arrival') return w.arrivalStatus !== 'confirmed';
  return true;
}

export const importWebForApp: ImportWebForApp = {
  aiFiles: {
    async open() {
      return (await readImports()).workspaces.filter((w) => importStillOpen(w));
    },
    note: fileStatus,
  },
  workspaceFiles: { change: changeWorkspaceFiles },
  linePrice,
  receiveAppShare,
  useAppShareAccount,
};
