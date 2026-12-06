// 流程类工具的卡片和执行（tools/ 下各定义上的 card、run、confirmed）共用的几样：收件文字写几个字、识别字段的中文名、
// 正式导入卡片存下来的内容。模型传的参数由注册表按各自的结构校验过，这里不再校验。
import { z } from 'zod';
import { fieldLabels } from '../../../import/shared/index.js';
import type { ImportCardItem } from '../order-import-card.js';
import { field } from './result-fields.js';

/** 收件箱条目的文字在订单导入卡片上最多写几个字（和收件箱工具 inbox.list 列表里给的一样） */
export const INBOX_TEXT_CHARS = 200;
/** 识别结果字段的中文名（按字段名查，查不到写字段名） */
export const fieldNames: Record<string, string> = fieldLabels;
/** 模型给的识别任务编号（不是文字的当没给） */
export const taskIdOf = (a: unknown) => {
  const taskId = field(a, 'taskId');
  return typeof taskId === 'string' ? taskId : undefined;
};

/** 正式导入卡片存下来的那几份（order-import-card.ts 的 importCard 写） */
const importCardItem: z.ZodType<ImportCardItem, ImportCardItem> = z.object({
  taskId: z.string(),
  workspaceId: z.string(),
  fileName: z.string(),
  content: z.string(),
  customerId: z.number().nullable(),
  productIds: z.array(z.number().nullable()),
  sameNameLines: z.array(z.string()),
});
export const storedImports = z.object({ imports: z.array(importCardItem) });

