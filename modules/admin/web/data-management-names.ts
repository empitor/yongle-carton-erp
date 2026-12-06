import { recordNames } from '../../flow/shared/index.js';

/** 数据管理里每种记录的中文名（工具条的种类、编辑窗的标题），单据和档案的叫法照 recordNames */
export const dataManagementNames: Record<string, string> = { ...recordNames, workspaces: 'AI识别工作区' };
