// 只管：会话里的工具定义——聊天记录（chat.*）。
// 执行要用到本轮聊天的状态，在 conversation.ts 和 chat/ 里。
import { toolSpec, workflowTool } from './context.js';
import { z } from 'zod';
import { toolKit } from '../../../core/server/index.js';
const { uuid } = toolKit;

/** 一次最多删几个会话 */
const DELETE_MAX = 200;

/** chat.delete 的参数；出卡片时交给 conversation.ts 的 deletionTargets 算出确定删哪几个 */
export const chatDeleteArgs = z.strictObject({
  threadIds: z.array(uuid).min(1).max(DELETE_MAX).optional(),
  all: z.boolean().optional(),
  includeCurrent: z.boolean().optional(),
});
export const sessionTools = [
  toolSpec({
    name: 'chat.list',
    description: '查当前账号的聊天会话：标题、消息数、最后更新时间；current 是当前会话。',
    risk: 'read',
    schema: z.strictObject({}),
  }),
  // 出确认卡片：卡片上列出确定删哪几个会话，确认时就删这几个
  workflowTool(
    {
      name: 'chat.delete',
      description:
        '删当前账号的聊天记录：要删聊天会话时用，不动业务数据，删了找不回。threadIds 删指定的，all 删全部其他会话，includeCurrent 连当前会话也清。',
      schema: chatDeleteArgs,
    },
    {
      card: (ctx, a) => {
        const { conversation } = ctx;
        const targets = ctx.services.assistant.conversations.deletionTargets(a, conversation.threadId, conversation.check());
        return {
          label: '删除聊天记录：' + (targets.threadIds.length ? targets.threadIds.length + ' 个会话' : '') + (targets.includeCurrent ? (targets.threadIds.length ? '，并' : '') + '清空当前会话' : ''),
          summary: [
            ...targets.titles.map((title, i) => ({ label: '会话 ' + (i + 1), value: title })),
            ...(targets.includeCurrent ? [{ label: '当前会话', value: '记录和附件全部清空' }] : []),
          ],
          warnings: ['聊天记录删了找不回；业务数据不受影响。'],
          args: { threadIds: targets.threadIds, includeCurrent: targets.includeCurrent },
        };
      },
      confirmed: (ctx, stored) => ctx.services.assistant.conversations.deleteThreads(stored, ctx.conversation.threadId, ctx.conversation.check()),
    },
  ),
];
