import { percentToBp } from '../percent';
import type { Field, SubmitValues } from '../form-values';
import { filled, numbered, optionalText } from '../submit-pick';

/* 新建固定资产窗口的字段表和提交内容。 */

export const assetSections = [
  { title: '什么资产', columns: 2 as const },
  { title: '值多少、用多久', columns: 2 as const },
  { title: '怎么记账', columns: 2 as const },
];

export const assetFields: Field[] = [
  { name: 'number', label: '编号', required: true, section: '什么资产' },
  { name: 'name', label: '名称', required: true, section: '什么资产' },
  { name: 'category', label: '类别', required: true, section: '什么资产', placeholder: '例如 设备、车辆' },
  { name: 'department', label: '部门', required: true, section: '什么资产' },
  { name: 'date', label: '入账日期', type: 'date', required: true, section: '值多少、用多久' },
  { name: 'original', label: '原值', type: 'money', required: true, section: '值多少、用多久' },
  { name: 'months', label: '使用月数', type: 'int', required: true, section: '值多少、用多久' },
  {
    name: 'residual',
    label: '残值率（%）',
    required: true,
    section: '值多少、用多久',
    hint: '例如 5，没有残值填 0',
  },
  { name: 'expenseAccount', label: '折旧费用科目', type: 'account', required: true, section: '怎么记账' },
  { name: 'counterAccount', label: '付款科目', type: 'account', required: true, section: '怎么记账' },
  {
    name: 'cashFlow',
    label: '现金流量项目',
    type: 'cash-flow',
    required: true,
    section: '怎么记账',
    span: 'full',
  },
];

/** 新建资产的正文：逐个字段取；残值率按百分比填，存万分比：5 → 500，2.5 → 250 */
export const assetBody = (v: SubmitValues) => ({
  number: filled(v.number, '编号'),
  name: filled(v.name, '名称'),
  category: filled(v.category, '类别'),
  department: filled(v.department, '部门'),
  date: filled(v.date, '入账日期'),
  original: numbered(v.original, '原值'),
  months: numbered(v.months, '使用月数'),
  residualBp: percentToBp(String(v.residual ?? '0'), '残值率'),
  expenseAccount: filled(v.expenseAccount, '折旧费用科目'),
  counterAccount: filled(v.counterAccount, '付款科目'),
  cashFlow: optionalText(v.cashFlow),
});
