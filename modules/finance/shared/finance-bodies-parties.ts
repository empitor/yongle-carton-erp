import { z } from 'zod';
import { dateSchema, previewDigestSchema } from '../../core/shared/index.js';
import {
  accountCodeSchema,
  centsSchema,
  depositActionKinds,
  depositKinds,
  MAX_DAY_OF_MONTH,
  partyKinds,
  periodSchema,
  requestIdSchema,
  statementStatuses,
  storedTaxModes,
  termTypes,
  versionSchema,
} from './finance.js';
import { bodyId, edit, label, money, partyId, partyKind, range, request } from './finance-inputs.js';
import { HUNDRED_PERCENT, partyTaxRate, percent, percentage } from './tax-rates.js';

/*
 * 财务“应收应付”块写接口的正文规则（接口表 finance-api-parties.ts 从这里推出正文类型，服务端 modules/finance/server/parties/ 照它校验）：
 * 手工往来、坏账、多付转抵、账期、到期日和重算、对账单、保证金、压款利息。
 */

/** 账期最长 3650 天（十年）、月结最多隔 120 个月；建表的 CHECK 同样的数 */
const TERM_MAX_DAYS = 3650;
const TERM_MAX_MONTHS = 120;
/** 一个单位最多几条现结优惠、分几期 */
const MAX_DISCOUNT_RULES = 20;
const MAX_INSTALLMENTS = 24;
/** 对账差异说明最多几个字 */
const DISCREPANCY_MAX = 1000;

export const termDays = z.number().int().min(0).max(TERM_MAX_DAYS);
export const termMonths = z.number().int().min(0).max(TERM_MAX_MONTHS);
/** 月结的付款日、截止日：1 到 31 号 */
export const dayOfMonth = z.number().int().min(1).max(MAX_DAY_OF_MONTH);
const calendar = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('days'), days: termDays }),
  z.strictObject({
    type: z.literal('monthly'),
    months: termMonths,
    paymentDay: dayOfMonth,
    cutoffDay: dayOfMonth.optional(),
  }),
]);
/** 账期里的其他约定（fin_party_terms.options）：现结优惠、分期、保证金、压款利息。存的就是它解析后的样子 */
export const termOptions = z
  .strictObject({
    discounts: z
      .array(
        z.strictObject({
          type: z.enum(['month', 'days', 'before_due']),
          days: termDays.default(0),
          rate: percentage,
        }),
      )
      .max(MAX_DISCOUNT_RULES)
      .default([]),
    installments: z
      .array(z.strictObject({ rate: percentage, rule: calendar }))
      .max(MAX_INSTALLMENTS)
      .default([])
      .refine(
        (v) => !v.length || v.reduce((n, r) => n + percent(r.rate), 0n) === HUNDRED_PERCENT,
        '分期比例合计须为 100%。',
      ),
    deposits: z.boolean().default(false),
    interest: z
      .strictObject({
        rate: percentage,
        unit: z.enum(['annual', 'monthly']),
        basis: z.enum(['overdue', 'document']),
        freeDays: termDays.default(0),
      })
      .nullable()
      .default(null),
  })
  .default(() => ({ discounts: [], installments: [], deposits: false, interest: null }));
/** 保存一个单位的账期（客户还是供应商、哪个单位在地址里；服务端补上再按整份校验） */
export const termsBody = z.strictObject({
  // none 是“没有约定”：到期日留空，和压 0 天（当天到期）分开存
  termType: z.enum(termTypes).default('days'),
  termDays: termDays.optional(),
  termMonths: termMonths.optional(),
  paymentDay: dayOfMonth.optional(),
  cutoffDay: dayOfMonth.nullable().default(null),
  options: termOptions.optional(),
  creditLimit: centsSchema.nullable().default(null),
  taxRate: partyTaxRate.nullable().optional(),
  taxMode: z.enum(storedTaxModes).nullable().optional(),
  version: versionSchema.optional(),
  requestId: requestIdSchema,
});

/** 手工新建一笔应收或应付 */
export const obligationBody = request.extend({
  kind: partyKind,
  partyId: bodyId,
  date: dateSchema,
  dueDate: dateSchema.nullable().optional(),
  amount: money,
  description: label,
  counterAccount: accountCodeSchema,
});
/** 坏账处理能选的方式：直接核销、计提准备（票据结算往来的 note 不走这里） */
export const badDebtChoices = ['writeoff', 'provision'] as const;
/** 坏账处理 */
export const badDebtBody = edit.extend({
  kind: z.enum(badDebtChoices),
  date: dateSchema,
  amount: money,
  reason: label,
  counterAccount: accountCodeSchema.optional(),
});
/** 转抵的一笔往来：编号和读到时的版本 */
const versionedObligation = z.strictObject({ id: bodyId, version: versionSchema });
/** 多付转抵：从多付的那笔转到还欠着的那笔 */
export const transferCreditBody = request.extend({
  date: dateSchema,
  from: versionedObligation,
  to: versionedObligation,
  amount: money,
});

/** 改一笔往来的到期日（null 是不设到期日） */
export const dueChangeBody = edit.extend({ dueDate: dateSchema.nullable(), reason: label });
/** 按新账期重算到期日：带回预览的 digest */
export const dueRecalculationBody = request.extend({
  kind: partyKind,
  partyId,
  digest: previewDigestSchema,
  reason: label,
});

/** 标记对账状态 */
export const statementMarkBody = range.extend({
  kind: partyKind,
  partyId,
  status: z.enum(statementStatuses),
  discrepancy: z.string().trim().max(DISCREPANCY_MAX).default(''),
  requestId: requestIdSchema,
  version: versionSchema.optional(),
});

/** 新建保证金 */
export const depositBody = request.extend({
  kind: z.enum(depositKinds),
  partyKind: z.enum(partyKinds),
  partyId: bodyId,
  accountId: bodyId,
  date: dateSchema,
  amount: money,
  description: label,
});
/** 保证金退回（要资金账户）或转抵货款（要往来） */
export const depositActionBody = edit.extend({
  kind: z.enum(depositActionKinds),
  date: dateSchema,
  amount: money,
  reason: label,
  accountId: bodyId.optional(),
  obligationId: bodyId.optional(),
});
/** 确认一次压款利息：算到哪天（默认今天）、改过的金额和原因 */
export const interestConfirmBody = request.extend({
  period: periodSchema,
  obligationId: bodyId,
  version: versionSchema,
  date: dateSchema.optional(),
  amount: centsSchema.optional(),
  reason: label.optional(),
});
