// 两端都用的设置页签地址（assistantManagementHash、businessSettingsTab）经出口给；页面说明、别名、地址和超级管理员页签的判断
// 只有助手打开页面（server/tools/ui-open.ts）用，不在出口。它们留在这里不搬服务端：搬过去基础的地址拼法 withPageQuery
// 就只剩服务端用，而基础的服务端出口个数已到上限，搬不进去。
import {
  isPageId,
  pageHref,
  pageIdOf,
  pageParams,
  withPageQuery,
  type PageId,
} from '../../core/shared/index.js';
import '../../ai/shared/index.js';
import type { FinancePageId } from '../../finance/shared/index.js';
import { modulePages } from '../../admin/shared/index.js';

export const assistantManagementHash = pageHref('ai-settings', { tab: 'tools' });
/**
 * 设置里能改业务的账号都能看的页签（读模板要业务编辑权限，只读和出纳看不到）。其余（API 配置、提示词、消息接入、高级）
 * 只给超级管理员账号：别的能改业务的账号设置页里只有这一个页签（src/app-shell.ts 的 settingsTabsOf），
 * 助手也不替他们打开那几个（ui.open）。
 */
export const businessSettingsTab = 'templates' as const;
/** 这个页面链接是不是设置里只给超级管理员账号的页签；没写页签的打开这个账号能看的那一页，不算 */
export function adminSettingsLink(url: string) {
  const tab = pageParams('ai-settings', url).tab;
  return pageIdOf(url) === 'ai-settings' && tab !== undefined && tab !== businessSettingsTab;
}
/** 财务页面说明（需要 finance:view；少一页编译不过）。 */
export const financePageTargets: Record<FinancePageId, string> = {
  finance: '财务概览（理论和实际盈亏、经营报表）',
  'finance-flow': '月度台账（流水、补税率）',
  'finance-ar': '应收应付（欠款明细、到期和计划、对账单、账期、保证金、利息）',
  'finance-cash': '资金发票（收付款、银行流水、票据、发票）',
  'finance-costs': '费用资产工资',
  'finance-ledger': '凭证账簿',
  'finance-reports': '报表结账',
  'finance-settings': '财务设置',
};
/** 助手用的全站页面说明（从 modules/core/shared/pages.ts 的 PageId 派生，少一页编译不过）。 */
export const erpPages: Record<PageId, string> = {
  dashboard: '今日（首页、工作台、经营概览）',
  orders: '订单（客户订单、销售订单）',
  purchases: '采购单（采购订货）',
  customers: '客户',
  suppliers: '供应商',
  products: '产品',
  production: '生产任务（生产管理）',
  warehouse: '库存（仓库）',
  inbox: '收件箱',
  'ai-import': 'AI 导入（AI智能订单导入）',
  'ai-settings': '设置（AI设置）',
  accounts: '账号管理（新建账号、审批申请、重置密码）',
  trash: '归档',
  guide: '使用说明',
  ...financePageTargets,
};
export const navigationAliases: Record<string, string> = {
  // 设置里的几个页签（助手按名字打开）
  'document-templates': pageHref('ai-settings', { tab: 'templates' }),
  'ai-plugins': assistantManagementHash,
  'ai-prompts': pageHref('ai-settings', { tab: 'prompts' }),
  // 记录模块（原材料库存、到货、流水这些）打开各自的页面（数据管理的 record-modules.ts）
  ...modulePages,
  delivery_plans: pageHref('warehouse', { kind: 'finished', deliveries: true }),
};
/** 至少有一项的列表（给 z.enum 用） */
function nonEmpty<T>(list: T[]): [T, ...T[]] {
  const [first, ...rest] = list;
  if (first === undefined) throw new Error('列表是空的');
  return [first, ...rest];
}
/** 助手能打开的全部页面和别名（ui.open 的 module 取值） */
export const navigationTargets = nonEmpty([...Object.keys(erpPages), ...Object.keys(navigationAliases)]);
export function pageLink(page: string, q?: string) {
  if (isPageId(page)) return pageHref(page, q ? { q } : undefined);
  const url = navigationAliases[page];
  if (!url) throw new Error('页面不存在。');
  return withPageQuery(url, q);
}
