import { z } from 'zod';
import { dateSchema, positiveQuantity } from '../../core/shared/index.js';
import {
  accountCodeSchema,
  cashAccountKinds,
  cashDocumentKinds,
  cashMethods,
  invoiceDirections,
  noteStatuses,
  versionSchema,
} from './finance.js';
import { bodyId, edit, label, money, partyKind, request } from './finance-inputs.js';
import { percentage } from './tax-rates.js';

/*
 * 财务“资金发票”块写接口的正文规则（接口表 finance-api-cash.ts 从这里推出正文类型，服务端 modules/finance/server/cash/ 照它校验）：
 * 资金账户、收付款和核销、承兑汇票、银行流水匹配、发票。
 */

/** 纳税人识别号最多几个字 */
const TAX_ID_MAX = 40;
/** 一张发票最多关联几笔往来 */
const LINKS_MAX = 200;
/** 一次核销、冲往来最多几笔 */
const ALLOCATIONS_MAX = 100;
/** 一条银行流水最多匹配几条分录 */
const MATCH_MAX_ENTRIES = 200;

/** 新建或改资金账户（不带 id 是新建） */
export const cashAccountBody = request.extend({
  id: bodyId.optional(),
  version: versionSchema.optional(),
  name: label,
  kind: z.enum(cashAccountKinds),
  accountCode: accountCodeSchema,
  lastFour: z
    .string()
    .regex(/^\d{4}$/)
    .nullable()
    .default(null),
  enabled: z.boolean().default(true),
});

/** 新建或改一笔待确认的收付款（不带 id 是新建） */
export const cashDocumentBody = request.extend({
  id: bodyId.optional(),
  version: versionSchema.optional(),
  kind: z.enum(cashDocumentKinds),
  accountId: bodyId,
  targetAccountId: bodyId.optional(),
  partyId: bodyId.optional(),
  date: dateSchema,
  amount: money,
  method: z.enum(cashMethods),
  description: label,
  counterAccount: accountCodeSchema.optional(),
  cashFlow: label.optional(),
});

/** 一笔核销：核哪笔往来（读到时的版本）、核多少、现结优惠多少 */
export const allocationInput = z.strictObject({
  obligationId: bodyId,
  version: versionSchema,
  amount: money,
  discount: z.number().int().nonnegative().default(0),
  reason: label.optional(),
});
/** 确认收付款，可以同时核销 */
export const cashConfirmBody = edit.extend({
  allocations: z.array(allocationInput).max(ALLOCATIONS_MAX).default([]),
});
/** 把收付款核销到往来 */
export const cashAllocateBody = edit.extend({
  date: dateSchema,
  allocations: z.array(allocationInput).min(1).max(ALLOCATIONS_MAX),
});

/** 票据指定冲哪几笔往来、各冲多少 */
export const noteAllocations = z
  .array(z.strictObject({ obligationId: bodyId, amount: money }))
  .max(ALLOCATIONS_MAX)
  .optional();
/** 收票、开票 */
export const noteBody = request.extend({
  kind: partyKind,
  partyId: bodyId,
  number: label,
  bank: label,
  date: dateSchema,
  dueDate: dateSchema,
  amount: money,
  allocations: noteAllocations,
});
/** 票据变更：背书、贴现、到期收款、退票 */
export const noteChangeBody = edit.extend({
  status: z.enum(noteStatuses).exclude(['held', 'cancelled']),
  date: dateSchema,
  reason: label,
  accountId: bodyId.optional(),
  counterAccount: accountCodeSchema.optional(),
  counterPartyId: bodyId.optional(),
  proceeds: money.optional(),
  allocations: noteAllocations,
});
/** 票据还记在预收、预付里的部分核销到欠款 */
export const noteAllocateBody = edit.extend({ date: dateSchema, allocations: noteAllocations });

/** 银行流水匹配上的一组分录（凭证编号、第几行） */
export const matchedEntries = z.array(z.strictObject({ voucherId: bodyId, position: bodyId }));
/** 匹配凭证分录：单行给 voucherId、position，一组给 entries；voucherId 为 null 是解除匹配 */
export const bankMatchBody = edit.extend({
  voucherId: bodyId.nullable().optional(),
  position: bodyId.optional(),
  entries: matchedEntries.min(1).max(MATCH_MAX_ENTRIES).optional(),
});

/** 发票的内容（金额是分，税率是百分数文字） */
export const invoiceFields = z.strictObject({
  direction: z.enum(invoiceDirections),
  type: label,
  number: label,
  date: dateSchema,
  partyId: bodyId,
  taxId: z.string().trim().max(TAX_ID_MAX).default(''),
  net: z.number().int(),
  rate: percentage,
  tax: z.number().int(),
  gross: z.number().int(),
  originalId: bodyId.optional(),
  attachmentId: bodyId.optional(),
});
/** 录入发票 */
export const invoiceBody = invoiceFields.extend({ requestId: request.shape.requestId });
/** 发票关联的一笔往来：金额、暂估金额，数量和单位一起填 */
const invoiceLink = z
  .strictObject({
    obligationId: bodyId,
    amount: money,
    estimateAmount: money.optional(),
    quantity: positiveQuantity.optional(),
    unit: label.optional(),
  })
  .refine((v) => !!v.quantity === !!v.unit, '发票数量和单位须一起填写。');
/** 改发票关联的往来（整组换掉） */
export const invoiceLinksBody = edit.extend({ links: z.array(invoiceLink).max(LINKS_MAX) });
/** 确认发票：部分红票要选对方科目 */
export const invoiceConfirmBody = edit.extend({ counterAccount: accountCodeSchema.optional() });
/** 发票能变更成的状态：进项认证、不可抵扣转出、作废 */
export const invoiceStatusChanges = ['certified', 'nondeductible', 'void'] as const;
/** 变更发票状态 */
export const invoiceStatusBody = edit.extend({
  status: z.enum(invoiceStatusChanges),
  date: dateSchema,
  counterAccount: accountCodeSchema.optional(),
  reason: label,
});
