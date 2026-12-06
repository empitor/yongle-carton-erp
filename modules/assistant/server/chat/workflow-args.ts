// 流程类工具的卡片和执行（tools/ 下各定义上的 card、run、confirmed）共用的几样：导出参数换成导出服务要的样子、
// 收件箱文字的字数、模型给的识别任务编号。模型传的参数由注册表按各自的结构校验过，这里不再校验。
import { AppError } from '../../../core/server/index.js';
import type { Actor, Store } from '../../../core/server/index.js';
import { OrderBatchService } from '../../../operations/server/index.js';
import type { ExportToolArgs } from '../tools/documents-inbox.js';
import { field } from './result-fields.js';

/** 收件箱条目的文字在收件箱列表里最多写几个字 */
export const INBOX_TEXT_CHARS = 200;
/** 模型给的识别任务编号（不是文字的当没给） */
export const taskIdOf = (a: unknown) => {
  const taskId = field(a, 'taskId');
  return typeof taskId === 'string' ? taskId : undefined;
};

/** 合在一份订货单里的几张采购单；没合就是 id 那一张 */
export const mergedIds = (a: ExportToolArgs) => (a.purchases?.length ? a.purchases.map((p) => p.id) : [a.id]);

/** 合并导出订货单时，助手的到货安排按行号写；换成订货单里的行键再交给和人工同一个导出服务。args 是 documents.export 校验过的参数。 */
export function exportArgs(store: Store, args: ExportToolArgs, actor: Actor): unknown {
  const schedule = args.schedule;
  if (!schedule?.length) return args;
  const rows = new OrderBatchService(store).draft(mergedIds(args), actor).rows;
  return {
    ...args,
    schedule: schedule.map((s) => {
      const row = rows[s.row - 1];
      if (!row) throw new AppError('订货单没有第 ' + s.row + ' 行，请先用 order_batch.draft 看合并后的行。');
      return { rowKey: row.key, quantity: s.quantity, dueDate: s.dueDate };
    }),
  };
}
