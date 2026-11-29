// 识别导入给别的模块用的服务接口（由 src/slots.ts 装进插槽，接口定义在 src/ui/slots.tsx）
import { importStillOpen } from '../../shared/import/index';
import { fileStatus } from './fileStatus';
import { changeWorkspaceFiles, readImports } from './workspace-api';

/** 识别导入给装配插槽用的服务合集（今日页待处理识别文件、数据管理/AI导入页文件归档删除） */
export const importServices = {
  aiFiles: {
    async open() {
      return (await readImports()).workspaces.filter((w) => importStillOpen(w));
    },
    note: fileStatus,
  },
  workspaceFiles: { change: changeWorkspaceFiles },
};
