import { z } from 'zod';
import { dateSchema, previewDigestSchema } from '../../core/shared/index.js';
import { partyKinds, periodSchema, storedTaxModes, versionSchema } from './finance.js';
import { bodyId, edit, label, request } from './finance-inputs.js';
import { TAX_RATE_RANGE_MESSAGE, taxRateProblem } from './tax-rates.js';

/*
 * 财务“事件”块和来源凭证写接口的正文规则（接口表 finance-api-events.ts、finance-api-ledger.ts 从这里推出正文类型，
 * 服务端 modules/finance/server/events/、ledger/derived-vouchers.ts 照它校验）：补财务资料、生成凭证、更正、
 * 红字冲销免开、批量补税率，来源生成的凭证撤回和红冲。
 */

/** 批量补税率一次最多几张 */
export const BATCH_MAX = 200;
/** 补财务资料时的依据说明最多几个字、一张单最多几行 */
const EVIDENCE_MAX = 1000;
const LINES_MAX = 1000;

/**
 * 补财务资料时人填的一行：精确金额、含税口径、税率（也是事件快照里 financialLines 的样子）。精确金额是文字，为了不丢精度。
 * 税率照往来条款同一份认法（tax-rates.ts 的 taxRateProblem）：超过 100% 和算金额时报同一句（TAX_RATE_RANGE_MESSAGE）；
 * 写法不对不带中文说明，全站的报错（userError）说成“税率：无效”。
 */
export const evidenceLine = z.strictObject({
  exact: z.string().regex(/^\d{1,24}(\.\d{1,24})?$/),
  mode: z.enum(storedTaxModes),
  rate: z
    .string()
    .trim()
    .superRefine((v, ctx) => {
      const problem = taxRateProblem(v);
      if (problem) ctx.addIssue({ code: 'custom', message: problem === 'range' ? TAX_RATE_RANGE_MESSAGE : 'invalid tax rate' });
    }),
});
/** 单张补财务资料：逐行的金额、口径、税率和依据 */
export const eventResolveBody = edit.extend({
  evidence: z.string().trim().max(EVIDENCE_MAX).optional(),
  lines: z.array(evidenceLine).min(1).max(LINES_MAX),
  /** 单张补时逐行标的无税、不开票（和 lines 一一对应）：标了的行由服务端按 NO_TAX 记，税率来源记 no_tax */
  noTax: z.array(z.boolean()).max(LINES_MAX).optional(),
});
/** 批量补税率：勾选的几张（items），或一个往来单位一个月还在资料待补的（partyId、kind、period） */
export const taxCompletionBatchBody = request.extend({
  items: z.array(z.strictObject({ id: bodyId, version: versionSchema })).min(1).max(BATCH_MAX).optional(),
  partyId: bodyId.optional(),
  kind: z.enum(partyKinds).optional(),
  period: periodSchema.optional(),
  rate: evidenceLine.shape.rate.optional(),
  mode: evidenceLine.shape.mode.optional(),
  noTax: z.boolean().default(false),
  usePartyDefault: z.boolean().default(false),
  evidence: z.string().trim().max(EVIDENCE_MAX).optional(),
});
/** 业务上只是统计口径的更正，确认知道了：写原因 */
export const acknowledgeBody = edit.extend({ reason: label });
/** 红字冲销免开：带回预览的 digest */
export const redWaiverBody = request.extend({ date: dateSchema, digest: previewDigestSchema });

/** 撤回来源生成的凭证（还没记账的） */
export const sourceVoucherWithdrawBody = request.extend({ version: versionSchema, reason: label });
/** 红冲来源生成的凭证（已记账的）：红冲日期 */
export const sourceVoucherReverseBody = sourceVoucherWithdrawBody.extend({ date: dateSchema });
