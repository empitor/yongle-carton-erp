// 助手登记完工的输入结构（只有服务端用）：在人工登记完工的同一份字段和选任务规则上（modules/flow/shared/production-completion.ts）再加两条必填。
import { z } from 'zod';
import { completionFields, withScopeRules } from '../../shared/production-completion.js';

/**
 * 助手登记完工：实际完工日期和每个任务的实际良品、废品数量都必填，不悄悄按今天、按剩余任务量全部良品入库。
 * 用户说“今天”就传今天的日期；没说就先问用户。人工页面的批量完工仍用 productionCompletionSchema。
 * 请求号模型可以不给：出卡片时服务器补一个（modules/assistant/server/tools/flow-docs.ts），执行时按上面的结构必填。
 */
export const assistantProductionCompletionSchema = withScopeRules(
  completionFields.extend({ requestId: z.uuid().optional() }),
).superRefine((v, ctx) => {
  if (!v.date)
    ctx.addIssue({
      code: 'custom',
      path: ['date'],
      message: '实际完工日期必填：用用户说的日期（说“今天”就传今天的日期），用户没说先问，不默认今天',
    });
  // 挂任务的才要逐个任务的数量；只登记不挂任务的（untasked）每行自己带良品、废品
  if ((v.taskIds?.length || v.allActive) && !v.quantities?.length)
    ctx.addIssue({
      code: 'custom',
      path: ['quantities'],
      message: '每个任务的实际良品、废品数量必填：用户没说先问，不按剩余任务量默认全部良品',
    });
});
