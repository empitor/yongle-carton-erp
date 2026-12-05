/*
 * 费用资产工资的页签叫法：页签条（CostsPage.tsx）和别处说“到哪个页签”（存货期初的“怎么办”）都用这一份。
 * 页签取值在 modules/finance/shared/page-routes.ts 登记。毛利并进“成本毛利”，员工借还款在“费用报销”页头的“更多”里。
 */

export const costsTabNames = {
  expenses: '费用报销',
  assets: '固定资产',
  payroll: '工资',
  costing: '成本毛利',
} as const;
const costsTabKeys = ['expenses', 'assets', 'payroll', 'costing'] as const;
/** 页签条的选项，按显示顺序 */
export const costsTabs = costsTabKeys.map((k) => [k, costsTabNames[k]] as const);
