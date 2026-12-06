// 流程类工具的卡片和执行（tools/ 下各定义上的 card、run、confirmed）共用的：模型给的识别任务编号。
// 模型传的参数由注册表按各自的结构校验过，这里不再校验。
import { field } from './result-fields.js';

/** 模型给的识别任务编号（不是文字的当没给） */
export const taskIdOf = (a: unknown) => {
  const taskId = field(a, 'taskId');
  return typeof taskId === 'string' ? taskId : undefined;
};
