import { RAW_UNIT } from '../../core/shared/index.js';
import { z } from 'zod';
import { dateSchema } from '../../core/shared/index.js';
import { positiveQuantity, quantityText } from '../../core/shared/index.js';
import { arrivalInput } from '../../operations/shared/index.js';
/** 一次登记里不挂任务的完工最多几行 */
const MAX_UNTASKED_LINES = 20;
const id = z.number().int().positive();
/** 登记完工的内容。请求号必填（防重复提交）；助手出卡片时没给的由服务器补，见 assistantProductionCompletionSchema */
/** 登记完工的字段（人工和助手共用；助手的结构在 modules/flow/server/assistant/completion-schema.ts） */
export const completionFields = z
  .strictObject({
    requestId: z.uuid(),
    taskIds: z.array(id).min(1).optional(),
    allActive: z.boolean().optional(),
    date: dateSchema.optional(),
    goodRatePct: z.number().positive().max(100).optional(),
    quantities: z
      .array(
        z.strictObject({ taskId: id, goodQuantity: quantityText, scrapQuantity: quantityText }),
      )
      .optional(),
    /** 不挂任务的完工（打样、补做）：哪个产品、合格、废品（废品也要明确写，没有就是 0，不替人补）；和挂任务的同一批登记，领料按产量比例一起分 */
    untasked: z
      .array(z.strictObject({ productId: id, goodQuantity: quantityText, scrapQuantity: quantityText }))
      .max(MAX_UNTASKED_LINES)
      .optional(),
    materials: z
      .array(
        z.strictObject({
          stockId: id.optional(),
          unit: z.literal(RAW_UNIT),
          issued: positiveQuantity,
          returned: quantityText.default('0'),
        }),
      )
      .min(1),
    allocation: z.enum(['shared-proportional', 'explicit']),
    distribution: z
      .array(
        z.strictObject({
          taskId: id,
          materials: z
            .array(
              z.strictObject({
                stockId: id,
                issued: positiveQuantity,
                returned: quantityText.default('0'),
              }),
            )
            .min(1),
        }),
      )
      .optional(),
    // 入哪个成品库存不用传：由任务的产品决定（一个产品只有一个，没有就新建、已归档的自动恢复）
    operator: z.string().trim().min(1).max(100).optional(),
    /** 批次备注：这次登记写的一句，记到生成的每张完工单的备注上，显示在成品库存的批次里 */
    notes: arrivalInput.noteText.default(''),
    /**
     * 只登记、稍后核对入库：每张任务存成一张待入库的完工单，不动库存，之后逐张“核对入库”。
     * 拆分、领料分摊、批次备注和直接登记入库完全一样；不传就是直接登记并入库。
     */
    pending: z.boolean().optional(),
  });
type CompletionScope = { taskIds?: number[]; allActive?: boolean; untasked?: unknown[] };
/** 选任务的两条规则：人工和助手共用 */
export const withScopeRules = <T extends z.ZodType<CompletionScope>>(schema: T) =>
  schema
    .refine((v) => !(v.taskIds?.length && v.allActive), '指定任务和全部待完工任务只能选一种')
    .refine((v) => !!v.taskIds?.length || !!v.allActive || !!v.untasked?.length, '请选生产任务，或者填不挂任务的完工');
export const productionCompletionSchema = withScopeRules(completionFields);
