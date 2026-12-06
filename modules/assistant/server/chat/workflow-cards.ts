// 流程类工具里算写入的（改业务数据、删东西、改提示词）：登记在这张固定的表里，和用户说了什么无关。
// 登记了的只出确认卡片：工具定义上的 card 由服务器算出卡片上给人看的内容（summary）和确认时原样执行的参数（args）；
// 人点确认后定义上的 confirmed 按存下来的参数执行。业务类工具（有方案生成器的）一律出卡片，不在这里，见 tool-step.ts。
// 不算写入的流程类工具在 workflow-direct.ts；流程类工具两边都没登记、登记了定义上却没有对应的执行，
// modules/assistant/tests/assistant-boundaries.test.ts 会拦。
import type { WorkflowContext } from '../order-import-state.js';
import type { ChatServices } from './run-state.js';
import { field } from './result-fields.js';
import { taskIdOf } from './workflow-args.js';

/** when 拿到的是模型传的参数（判断状态行写什么时还没按命令的结构校验，只看几个开关） */
type Entry = {
  /** 只有这种情况才算写入（比如导出带不带“交付后标记出库”、改的识别结果是不是这次对话带进来的）；不给就是一律算 */
  when?: (args: unknown, svc: ChatServices, ctx: WorkflowContext) => boolean;
  /** 卡片和执行都在业务类的写入表里（tools.ts），和业务类工具一样出卡片；不给就是定义上的 card、confirmed */
  planned?: true;
};

/**
 * 改识别结果、匹配档案、撤回修改：这次对话里用户自己交来的那几份（上传后识别的、从收件箱转来的）直接改（workflow-direct.ts）；
 * 动别的识别结果（关联进来的、别人待导入的）出卡片。按这份东西是不是这次对话带进来的判断，不看用户说了什么
 */
const draftEdit: Entry = { when: (a, svc, ctx) => !svc.orderWorkflow.ownTask(ctx, taskIdOf(a)) };

export const WORKFLOW_WRITES: Record<string, Entry> = {
  // 带 markShipped（交付后出库扣库存）、markOrdered（交付后标已订货）的导出：文件下载完成后单据状态就变
  'documents.export': { when: (a) => !!(field(a, 'markShipped') || field(a, 'markOrdered')) },
  'prompts.propose': {},
  'chat.delete': {},
  // 正式导入：一份或几份，一张卡片列全
  'order_import.execute': {},
  // 改识别结果、匹配档案、撤回修改（只动别的识别结果时出卡片，见 draftEdit）
  'order_import.edit': draftEdit,
  'order_import.match': draftEdit,
  'order_import.undo': draftEdit,
  // 识别工作区的归档、恢复、复制、删除（删除的卡片按删除画，plan-rules.ts 的 destructivePlan）；只列出不算
  'management.workspaces': { when: (a) => field(a, 'action') !== 'list', planned: true },
  // 把已有的识别工作区当到货单重新识别：会改那份工作区的类型和识别结果（传附件的只是新识别一份，不算）
  'arrival.recognize': { when: (a) => !!field(a, 'workspaceId') },
  // 收件箱的条目转进 AI 导入：条目的状态会变（别人也看得到）
  'order_import.from_inbox': {},
  'marks.add': {},
  'marks.remove': {},
  // 备份：每次多出一份完整备份，手动做的不会自动清理
  'system.backup': {},
  // 收件箱全员共用：放进去的东西别人也看得到
  'inbox.add': {},
};

/** 这次调用算不算流程类的写入；算就返回登记。 */
export function workflowWrite(name: string, args: unknown, svc: ChatServices, ctx: WorkflowContext) {
  const entry = Object.hasOwn(WORKFLOW_WRITES, name) ? WORKFLOW_WRITES[name] : undefined;
  return entry && (!entry.when || entry.when(args ?? {}, svc, ctx)) ? entry : undefined;
}
