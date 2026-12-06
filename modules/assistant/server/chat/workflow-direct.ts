// 流程类工具里不算写入、直接执行的：只读的、只动这次对话里交来的识别结果的、只花模型费用的（新识别一份文件）。
// 每个都登记在这里并写明为什么不用确认；执行是工具定义上的 run。算写入的在 workflow-cards.ts。
// does：这一轮“服务器实际做了什么”那一行里怎么写（可以按执行结果写）；不给就按查询算。
import { field } from './result-fields.js';

type Direct = { does?: string | ((result: unknown) => string) };

/** 长期记忆的记、改、忘、开关：回复下面那一行照执行结果写（“已记住：……”“已改记忆：改之前 → 改之后”） */
const memory: Direct = { does: (result) => String(field(result, 'message')) };

export const WORKFLOW_DIRECT: Record<string, Direct> = {
  // 只读
  'order_import.list': {},
  'order_import.get': {},
  'order_import.preview': {},
  // 把已有工作区关联进会话：不复制、不识别、不改业务数据
  'order_import.attach': {},
  // 识别：花模型费用，只生成识别结果，不进业务表（重试只对没识别成的那份；把已有工作区改成到货单再识别要出卡片）
  'order_import.start': {
    // 按服务器记下的“这次真调了模型的份数”写，不看回执文字；没调模型的（已有结果、上次失败或中断）逐份原因在回执里
    does: (result) => (Number(field(result, 'recognizedCount')) > 0 ? '识别订单文件' : '没有重新识别订单文件'),
  },
  'order_import.retry': { does: '重新识别订单文件' },
  'arrival.recognize': { does: '识别到货单' },
  // 改识别结果、匹配档案、撤回修改：只动识别结果这份待核对的东西，不是业务数据，能撤回；
  // 正式导入那张卡片会把全部内容给人看，人点了才进业务表。只限这次对话里用户自己交来的那几份，动别的出卡片（workflow-cards.ts）
  'order_import.edit': { does: '改识别结果（还没导入）' },
  'order_import.match': { does: '给识别结果匹配档案（还没导入）' },
  'order_import.undo': { does: '撤回识别结果的上一次修改' },
  // 长期记忆：不出确认卡片。用户定的——长期记忆照一般 AI 助手的做法，从对话里自己记、自己改；记了什么在回复下面标出来，
  // “更多 → 记忆”里看得见、能改、能删，自动记忆能关。它改变不了确认和权限，带给模型时写明“可能不准”（memory-rules.ts）
  'memory.save': memory,
  'memory.update': memory,
  'memory.forget': memory,
  'memory.auto': memory,
  // 只列出识别工作区（归档、恢复、复制、删除出卡片，见 workflow-cards.ts）。在用的每份带写好的状态叫法（和 AI 导入页同一份），
  // 不带“有没有识别结果”的英文字段，免得模型照字段说成别的词（数据管理的 modules/admin/server/assistant/management.ts）
  'management.workspaces': {},
  // 不带“交付后标记出库/已订货”的导出：只生成文件给浏览器下载，单据状态不变
  'documents.export': { does: '导出单据文件（单据状态不变）' },
};
