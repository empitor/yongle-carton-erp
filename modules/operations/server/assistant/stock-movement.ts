// 交给助手的工具：盘点和手工出入库（inventory.propose_movement）。和库存页“出入库”同一个服务 OperationsService.move，
// 出方案时在回滚点里试一遍，确认后照方案存的输入再调一次（输入仍由服务核对）。
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { Actor } from '../../../core/server/index.js';
import { AppError, rehearse, toolKit } from '../../../core/server/index.js';
import { operationsSharedForAssistant } from '../../shared/index.js';
import { OperationsService } from '../service.js';
import type { OperationsToolContext as ToolContext } from '../sockets/operations-for-assistant.js';
const { idAndInput, positive } = toolKit;
type ToolPlan = toolKit.ToolPlan;
const { planTool } = toolKit.makers<ToolContext>();

/** 盘点、手工出入库：和人工出入库同一份写法，版本、请求编号出方案时补 */
const movementToolSchema = operationsSharedForAssistant.movementSchema
  .pick({ action: true, quantity: true, date: true, notes: true })
  .extend({ id: positive });

function buildMovement(ctx: ToolContext, tool: string, { id, ...rest }: z.output<typeof movementToolSchema>, actor: Actor): ToolPlan {
  const ops = new OperationsService(ctx.store),
    before = ops.views.items(false, id)[0];
  if (!before) throw new AppError('库存品不存在。');
  const input = { ...rest, expectedVersion: before.version, requestId: randomUUID(), acknowledged: true as const },
    after = rehearse(ctx.store.db, () => ops.move(id, input, actor));
  return {
    tool,
    args: { id, input },
    label: input.action === 'adjust' ? '盘点调整' : input.action === 'in' ? '手工入库' : '手工出库',
    highRisk: true,
    before,
    after,
    warnings: ['会改变实际库存，记一笔出入库流水，以后不能改；不换算单位。'],
  };
}

export const stockMovementTools = [
  planTool(
    {
      name: 'inventory.propose_movement',
      description: '盘点或手工出入库：盘点、手工出入库时用。quantity 用十进制字符串，notes 写原因；不能负库存，不换算单位。',
      risk: 'high',
      schema: movementToolSchema,
    },
    {
      build: buildMovement,
      commit: (ctx, plan, actor) => {
        const { id, input } = idAndInput.parse(plan.args);
        return new OperationsService(ctx.store).move(id, input, actor);
      },
    },
  ),
];
