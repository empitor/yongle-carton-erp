// 给别的模块嵌的单据窗口，合成一个对象经 index.ts 对外：
// AI 导入的到货单类型直接用这里的到货表单、核对窗，到货的编辑和核对入库只有这一套；
// 改已生效的到货、送货、完工单的数量只有“更正××单”一条路，只改说明走“编辑”窗，AI 导入、数据管理也打开它们
import CorrectionDialog from './CorrectionDialog';
import DocumentInfoDialog from './DocumentInfoDialog';
import { FlowReviewDialog } from './FlowDialogs';
import { FlowEditor } from './FlowEditor';

export const FlowDialogs = { FlowEditor, FlowReviewDialog, CorrectionDialog, DocumentInfoDialog };
