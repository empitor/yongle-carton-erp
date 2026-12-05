import { z } from 'zod';
import { dateSchema } from '../../core/shared/index.js';
import { accountCodeSchema, AUXILIARY_TEXT_MAX, BASIS_POINTS, centsSchema, periodSchema, versionSchema } from './finance.js';
import { bodyId, edit, expectedVoucher, label, money, request } from './finance-inputs.js';

/*
 * 财务“费用资产工资”块写接口的正文规则（接口表 finance-api-costs.ts 从这里推出正文类型，服务端 modules/finance/server/expenses/ 照它校验）：
 * 费用单和员工借还款、固定资产和折旧、工资计提和发放。
 */

/** 折旧最长 1200 个月（一百年） */
const ASSET_MAX_MONTHS = 1200;
/** 员工借还款的工号、姓名：会记成分录的员工辅助，上限和辅助项一样；超了按窗口里的格子叫法说 */
const employeeText = (name: string) =>
  z.string().trim().min(1, `${name}要填。`).max(AUXILIARY_TEXT_MAX, `${name}最多 ${AUXILIARY_TEXT_MAX} 个字。`);

/** 新建或改费用单（不带 id 是新建） */
export const expenseBody = request.extend({
  id: bodyId.optional(),
  version: versionSchema.optional(),
  employeeId: label,
  employeeName: label,
  department: label,
  date: dateSchema,
  accountCode: accountCodeSchema,
  amount: money,
  description: label,
  invoiceId: bodyId.optional(),
  attachmentId: bodyId.optional(),
});
/** 费用单的动作：提交、审批、驳回、付款 */
export const expenseActions = ['submit', 'approve', 'reject', 'pay'] as const;
/** 费用单走一步（付款要日期和资金账户，驳回写原因） */
export const expenseTransitionBody = edit.extend({
  action: z.enum(expenseActions),
  date: dateSchema.optional(),
  accountId: bodyId.optional(),
  reason: label.optional(),
});
/** 员工借款、还款 */
export const advanceKinds = ['loan', 'repayment'] as const;
/** 员工借还款（直接生成凭证） */
export const employeeAdvanceBody = request.extend({
  date: dateSchema,
  accountId: bodyId,
  employeeId: employeeText('员工工号'),
  employeeName: employeeText('员工姓名'),
  amount: money,
  kind: z.enum(advanceKinds),
  description: label,
  accountCode: accountCodeSchema,
});

/** 新建固定资产 */
export const assetBody = request.extend({
  number: label,
  name: label,
  category: label,
  original: money,
  date: dateSchema,
  months: z.number().int().min(1).max(ASSET_MAX_MONTHS),
  residualBp: z.number().int().min(0).max(BASIS_POINTS),
  department: label,
  expenseAccount: accountCodeSchema,
  counterAccount: accountCodeSchema,
  cashFlow: label.optional(),
});
/** 资产变动：换部门、换费用科目 */
export const assetChangeBody = edit.extend({
  date: dateSchema,
  department: label,
  expenseAccount: accountCodeSchema,
  reason: label,
});
/** 处置资产：有收入的要资金账户 */
export const assetDisposeBody = edit.extend({
  date: dateSchema,
  proceeds: centsSchema.default(0),
  accountId: bodyId.optional(),
  reason: label,
});
/** 计提折旧（redo 是撤回原来的计提重做） */
export const depreciationBody = request.extend({
  period: periodSchema,
  redo: z.boolean().default(false),
  expectedVoucherId: expectedVoucher,
});

/** 计提工资：社保、公积金、个税挂哪个科目 */
export const payrollConfirmBody = request.extend({
  period: periodSchema,
  socialAccount: accountCodeSchema.optional(),
  housingAccount: accountCodeSchema.optional(),
  taxAccount: accountCodeSchema.optional(),
  /** 工资表改过，撤回原来的计提（已记账的红冲）按现在的工资表重做 */
  redo: z.boolean().default(false),
  expectedVoucherId: expectedVoucher,
});
/** 发一次工资：不填金额是发完剩下的 */
export const payrollPayBody = request.extend({
  period: periodSchema,
  date: dateSchema,
  accountId: bodyId,
  amount: money.optional(),
});
