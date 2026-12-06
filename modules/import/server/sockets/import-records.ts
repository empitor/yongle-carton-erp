/**
 * 正式导入的记录读法的形状（纯形状，不挂在哪个插座值上）：交给装配的 importForApp（收件箱的地址要它）和
 * 交给助手的 importForAssistant（收件箱的工具、识别导入的命令读收件要它）都给这一种。实现是 manager.ts 的 ImportManager.importRecords。
 */
import type { ImportWorkspaceView } from '../../shared/index.js';

/** 正式导入的记录读法（收件箱查转订单的收件建出的订单）：只读业务库，不用识别工作区 */
export type ImportRecords = {
  /** 这几份工作区导入出的订单，按工作区编号；没导入过的不在里面 */
  importedOrders: (workspaceIds: readonly string[]) => ReadonlyMap<string, NonNullable<ImportWorkspaceView['imported']>>;
  /** 导入出这张订单的工作区编号 */
  importSources: (orderId: number) => readonly string[];
};
