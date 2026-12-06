/* 记账模板（fin_templates）的叫法（各用途的叫法只在页面上用，在 web/ledger/template-field-titles.ts），送货、到货模板往来科目的限制，和改模板的正文规则：页面和服务端校验用同一份。 */
import { z } from 'zod';
import { accountCodeSchema } from './finance.js';
import { edit, label } from './finance-inputs.js';

/** 模板里一项用途的名字最长几个字 */
const FIELD_NAME_MAX = 40;
/** fin_templates.mapping：用途 → 科目编码。保存时按它收，读出来也按它解析 */
export const templateMapping = z.record(z.string().max(FIELD_NAME_MAX), accountCodeSchema);
/** 改一个记账模板各用途对应的科目（接口表 finance-api-settings.ts 从这里推出正文类型） */
export const templateBody = edit.extend({ name: label, mapping: templateMapping });

/** 模板名 → 叫法（modules/finance/tests/finance-settings.test.ts 比对建库预置的每个模板） */
export const templateTitles: Record<string, string> = {
  'delivery.confirmed': '送货确认',
  'arrival.confirmed': '到货暂估',
  'settlement.discount': '现结优惠',
  deposit: '保证金',
  interest: '压款利息',
  notes: '承兑票据',
  bad_debt: '坏账',
  expense: '费用报销',
  asset: '固定资产',
  payroll: '工资',
  inventory: '存货和成本',
};

/**
 * 送货、到货生成的凭证里往来科目（party）只能是应收账款（1122）、应付账款（2202）或它们的下级：
 * 对账单、账龄、收付款核销、票据、发票都按这两个科目算，改成别的科目两边就对不上。
 */
export const templatePartyAccounts: Record<string, { code: string; name: string }> = {
  'delivery.confirmed': { code: '1122', name: '应收账款' },
  'arrival.confirmed': { code: '2202', name: '应付账款' },
};
