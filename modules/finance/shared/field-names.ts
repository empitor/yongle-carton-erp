import { fieldRegistry } from '../../core/shared/index.js';

// 财务的栏目叫法：财务接口的输入没过校验时，全站的报错（server/http-errors.ts → userError）按它说是哪一项。
// 只有服务端用，由财务服务端入口（server/index.ts）引，不经 shared/index.ts 进前端首屏。
// 别的模块没有的登记成全站栏目；别的模块同名、意思不同的（mode、account、from、to、entries）只登记在“财务”这种记录下，
// 地址里有 /finance 的报错按它说（kind、date、amount 这些照全站的叫法）。
const fields = {
  period: { label: '会计期间' },
  dueDate: { label: '到期日' },
  metric: { label: '统计项目' },
  sourceMonth: { label: '单据月份' },
  missingTax: { label: '缺税率筛选' },
  accountCode: { label: '科目编码' },
  accountId: { label: '资金账户' },
  partyId: { label: '往来单位' },
  bankBalance: { label: '银行余额' },
  debit: { label: '借方金额' },
  credit: { label: '贷方金额' },
  rate: { label: '税率' },
  description: { label: '摘要' },
  reason: { label: '原因' },
} as const;
/** 只在财务这种记录下这样叫的 */
const financeOnly = {
  from: { label: '起始日期' },
  to: { label: '截止日期' },
  mode: { label: '含税口径' },
  account: { label: '科目编码' },
  entries: { label: '分录' },
} as const;

type FieldDefinitions = typeof fields & typeof financeOnly;
declare global {
  interface ErpFieldDefinitions extends FieldDefinitions {}
}

fieldRegistry.register({
  fields,
  records: {
    finance: { fields: { ...financeOnly, kind: { label: '类型' } }, lines: { mode: financeOnly.mode } },
  },
});
