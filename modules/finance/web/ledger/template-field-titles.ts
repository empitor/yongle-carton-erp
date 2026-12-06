// 记账模板页上各用途的叫法（模板名的叫法和往来科目的限制在 modules/finance/shared/templates.ts）

/** 每个模板里各用途 → 叫法（modules/finance/tests/finance-settings.test.ts 比对建库预置的每个模板） */
export const templateFieldTitles: Record<string, Record<string, string>> = {
  'delivery.confirmed': { party: '往来（应收）', net: '收入', tax: '销项税额' },
  'arrival.confirmed': { party: '往来（应付）', net: '入库成本' },
  'settlement.discount': { fee: '优惠计入' },
  deposit: { paid: '交出的保证金', received: '收到的保证金' },
  interest: { fee: '利息计入' },
  notes: { receivable: '收到的承兑汇票', payable: '开出的承兑汇票' },
  bad_debt: { expense: '坏账损失' },
  expense: { liability: '报销款' },
  asset: { asset: '固定资产原值', depreciation: '累计折旧', disposal: '固定资产清理', gain: '处置收益', loss: '处置损失' },
  payroll: { wages: '应发工资', social: '社保', housing: '公积金', tax: '个税' },
  inventory: { raw: '原材料', finished: '库存商品', material: '生产领料', sales: '销售成本', adjustment: '盘点差异' },
};
