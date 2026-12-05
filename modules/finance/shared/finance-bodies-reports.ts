import { z } from 'zod';
import { accountCodeSchema, centsSchema, periodSchema, versionSchema } from './finance.js';
import { bodyId, edit, expectedVoucher, label, request } from './finance-inputs.js';

/*
 * 财务“报表结账”块写接口的正文规则（接口表 finance-api-reports.ts 从这里推出正文类型，服务端 modules/finance/server/costing/、
 * reports/ 照它校验）：月末成本、预算、税费计提、结转利润、结账和反结账。
 */

/** 一次计算成本最多填几行期初成本、几笔出入库金额 */
const COSTING_INPUT_MAX = 2000;

/** 启用月已有库存的期初成本：库存品、单位、数量（要和流水结存对上）、金额 */
export const opening = z.strictObject({
  stockId: bodyId,
  unit: label,
  quantity: z.number().int().nonnegative(),
  amount: centsSchema,
});
/** 人填的一笔出入库金额和对方科目（也原样记进成本计算的执行明细） */
export const manual = z.strictObject({
  movementId: label,
  unit: label,
  amount: centsSchema,
  counterAccount: accountCodeSchema.optional(),
  reason: label,
});
/** 算（或重做）一个月的成本 */
export const costingBody = request.extend({
  period: periodSchema,
  opening: z.array(opening).max(COSTING_INPUT_MAX).default([]),
  valuations: z.array(manual).max(COSTING_INPUT_MAX).default([]),
  /** 这个月已经算过：撤回原来的（以后月份算过的一起撤回），按现在的数重算 */
  redo: z.boolean().default(false),
  expectedVoucherId: expectedVoucher,
});

/** 存一个科目一个月的预算（分） */
export const budgetBody = request.extend({
  period: periodSchema,
  accountCode: accountCodeSchema,
  amount: centsSchema,
  version: versionSchema.optional(),
});

/** 计提税费 */
export const closingTaxBody = request.extend({
  period: periodSchema,
  /** 收入、费用或税率变了，撤回原来的计提（已记账的红冲）按现在的数重做 */
  redo: z.boolean().default(false),
  expectedVoucherId: expectedVoucher,
});
/** 结转利润；12 月可以连年度利润一起结（annual） */
export const closingProfitBody = request.extend({ period: periodSchema, annual: z.boolean().default(false) });
/** 结账 */
export const closeBody = edit.extend({ period: periodSchema });
/** 反结账：写原因 */
export const reopenBody = edit.extend({ period: periodSchema, reason: label });
