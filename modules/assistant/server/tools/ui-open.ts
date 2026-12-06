// 助手工具：打开页面（ui.open）。经营概况（overview.get）归业务总览、财务只读工具归财务，都经各自的插座进工具目录。
import { z } from 'zod';
import { requirePermission, requireSuperAdminAccount } from '../../../core/server/index.js';
import { AppError } from '../../../core/server/index.js';
import { financeOnlyAccount, financeOnlyPageAllowed } from '../../../core/shared/index.js';
import { isFinancePage } from '../../../finance/shared/index.js';
// 页面说明、别名和地址只有这里用，不在出口（为什么留在共用文件见那份开头）
import { adminSettingsLink, navigationTargets, pageLink } from '../../shared/assistant-navigation.js';
// 这些页面所属模块由助手使用，独立构造工具时也要登记各自的地址。
import '../../../ai/shared/index.js';
import '../../../import/shared/index.js';
import '../../../inbox/shared/index.js';
import '../../../system/shared/index.js';
import { readTool } from './context.js';
import { requireSignedIn } from '../../../core/server/index.js';
import { adminForAssistant } from '../../../admin/server/index.js';
import { toolKit } from '../../../core/server/index.js';
const { positive } = toolKit;
/** 带编号打开的是记录模块里的一条（插座 adminForAssistant 的 recordModules），按 records.get 读 */
const moduleSchema = z.enum(adminForAssistant.recordModules.names);

export const uiOpenTools = [
  readTool(
    {
      name: 'ui.open',
      description: '打开业务页面：要带人去某个页面或某条记录时用。module 加记录 id，或用 q 搜。不能打开外部网址。',
      // 页面和记录类别都在 module 里（navigationTargets 包含全部页面），不再另给一个重复的 page
      schema: z.strictObject({
        module: z.enum(navigationTargets).optional(),
        id: positive.optional(),
        q: z.string().max(100).optional(),
      }),
    },
    (ctx, v, who) => {
      const actor = requireSignedIn(who);
      const target = v.module;
      if (!target) throw new AppError('请指定一个有效页面目标。');
      if (isFinancePage(target)) {
        requirePermission(actor, 'finance:view');
        return { url: pageLink(target, v.q), page: target };
      }
      if (financeOnlyAccount(actor) && (v.id || !financeOnlyPageAllowed(target)))
        throw new AppError('出纳账号只能查看财务数据。', 403);
      if (v.id) return ctx.tools.read('records.get', { module: moduleSchema.parse(target), id: v.id }, actor);
      const url = pageLink(target, v.q);
      // 设置里只给超级管理员账号的页签（提示词、插件与工具这些），别的账号界面上看不到，助手也不打开
      if (adminSettingsLink(url)) requireSuperAdminAccount(actor, '打开设置里的这个页签');
      return { url, page: target };
    },
  ),
];
