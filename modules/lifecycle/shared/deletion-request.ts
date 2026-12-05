import { z } from 'zod';
import { previewDigestSchema } from '../../core/shared/index.js';

/*
 * 业务界面删除（POST /deletions/preview、/deletions/execute）收什么、回什么：服务端删除引擎
 * （modules/lifecycle/server/deletion-plan.ts、database-maintenance.ts）按它校验和读回，接口表 deletion-api.ts 照它写类型；
 * 助手的删除预览也用 deletionSelection。
 */

/** 一次最多删几条（页面批量删除、助手 records.delete 一次给几个编号，都是这个上限） */
export const DELETION_MAX_RECORDS = 100;
/**
 * 删掉动过库存的单据时库存怎么处理：recalculate 库存一起改回（当这张单子没发生过，默认）；
 * preserve 库存数量不动，它的流水留着、改成“系统维护”流水（来源 database-maintenance）
 */
export const inventoryPolicies = ['preserve', 'recalculate'] as const;
/**
 * 影响清单里流水行的方向（入库、出库）。值归采购库存（modules/operations/shared/operations.ts 的 movementDirections）；
 * 删除归档在共用-业务最底层、引不到采购库存，照抄一份，modules/operations/tests/movement-directions.test.ts 核对两边一样。
 */
export const movementDirections = ['in', 'out'] as const;
/** 影响清单的一行（删除预览给界面和助手；删完的结果也带着它，同一请求重试时按它读回） */
export const impactRowSchema = z.object({
  table: z.string(),
  id: z.union([z.number(), z.string()]),
  name: z.string(),
  action: z.enum(['delete', 'detach']),
  kind: z.string().optional(),
  direction: z.enum(movementDirections).optional(),
  partOf: z.string().optional(),
  keptBatch: z.string().optional(),
  removedMovements: z.enum([...movementDirections, 'both']).optional(),
  fields: z.array(z.string()).optional(),
});

export function deletionSchemas<const M extends readonly string[]>(modules: M) {
  const deletionSelection = z.strictObject({
    module: z.enum(modules),
    items: z.array(z.strictObject({ id: z.number().int().positive(), version: z.number().int().positive() }))
      .min(1).max(DELETION_MAX_RECORDS),
    inventoryPolicy: z.enum(inventoryPolicies).default('recalculate'),
  });
  // 连带删除独立记录时必须带预览给的范围摘要，重试按请求编号和这个范围认回原请求。
  const deletionRequestSchema = deletionSelection.extend({
    requestId: z.uuid(),
    deletionDigest: previewDigestSchema.optional(),
  });
  const deletionResultSchema = z.object({
    module: deletionSelection.shape.module,
    action: z.literal('delete'),
    count: z.number(),
    deleted: z.literal(true),
    impact: z.array(impactRowSchema),
    results: z.array(z.object({ id: z.number(), deleted: z.literal(true) })),
  });
  return { deletionSelection, deletionRequestSchema, deletionResultSchema };
}
