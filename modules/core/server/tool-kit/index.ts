// 工具写法（基础出口里的 toolKit）：各模块写交给助手的工具都用这一份——定义写法、方案和卡片的形状、上下文的形状、
// 确认卡片上一种记录怎么写的形状、一种记录交给数据管理的记录适配的形状、共用的参数小件。
// 只有形状和不带业务的小件；哪些算写入、谁能用、要不要密码是助手的界限，不在这里。
export { makers } from './define.js';
export type { CheckedCall, PlannedCard, ToolDefinition } from './define.js';
export type { CardLine, ToolPlan, WorkflowCard } from './plan.js';
export type { InConversation, ReadExtra, ToolContext, ToolConversation, ToolFile, ToolEmit, ToolShell, ToolSlot } from './context.js';
export type { RecordCardKind } from './card.js';
export type { IndexEntry, Linkable, ManagedAdapter, ManagedSave, RecordAdapter, Specific } from './record-adapter.js';
export { countBy } from './record-adapter.js';
export { MONTHS_MAX, OFFSET_MAX, SHORT_TEXT_CHARS, clip, fail, idAndInput, paging, planInput, positive, timeText, uuid } from './params.js';
