// 删除归档几家共用的只读窗口（插座 lifecycleReads）：删除的条数上限、影响行的结构、库存怎么处理的选项和叫法、删除选择的结构、
// 卡片标题。数据管理交给助手的 records.*、management.* 命令和助手的卡片、页面都按它写；都是不改数据的值和算法。
import { z } from 'zod';
import { deletionBusiness } from './deletion-business.js';
import { DELETION_MAX_RECORDS, impactRowSchema, inventoryPolicies } from './deletion-request.js';

export const lifecycleReads = {
  DELETION_MAX_RECORDS,
  impactRowSchema,
  inventoryPolicies,
  deletionSelection: z.lazy(() => deletionBusiness().deletionSelection),
  get deletionHeadline() { return deletionBusiness().deletionHeadline; },
  get deletionModuleTable() { return deletionBusiness().deletionModuleTable; },
  get inventoryOptions() { return deletionBusiness().inventoryOptions; },
};
