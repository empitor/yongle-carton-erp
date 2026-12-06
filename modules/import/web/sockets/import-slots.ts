/**
 * 前端-识别的页面里留给别家的位置（插槽）要的形状：本模块在 web/slots.ts 用基础的 componentSlot 按这里的形状取，
 * 装配（src/slots.ts）按提供方的插座值填，对不上编译不过。
 */
import type { UiComponent } from '../../../core/web/index';

/** 处理一份识别文件的结果：办成了带新文件的编号，没办成带原因 */
type WorkspaceFileResult =
  | { id: string; success: true; result: { id: string } }
  | { id: string; success: false; message: string };

export type ImportSlots = {
  /** 数据管理编辑窗（数据管理给，只有本机管理员用）：从识别页打开时直接看识别文件 */
  DataManagementEditor: UiComponent<{ close(): void; initialModule?: 'workspaces' }>;
  /** 本机管理员的数据管理接口（数据管理给） */
  admin: {
    /** 复制一份 AI 识别文件（本机管理员用来改识别结果、重新识别） */
    forkWorkspace(id: string): Promise<{ results: WorkspaceFileResult[] }>;
  };
};
