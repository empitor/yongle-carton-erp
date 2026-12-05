import { pageRegistry } from '../../core/shared/index.js';
import { outstandingEventStatuses } from './event-statuses.js';

const { flag, posInt, text, oneOf, readOnly } = pageRegistry.params;
/** 业务单据页带过去的状态筛选：all 是“全部”，其余是挡结账的几种财务事件状态（结账页“业务单据”一步按项落过去） */
const ledgerStatuses = ['all', ...outstandingEventStatuses] as const;
const arTabs = ['items', 'soon', 'statement', 'terms', 'held', 'aging', 'plan', 'discount', 'deposits', 'interest'] as const;
const cashTabs = ['documents', 'accounts', 'notes', 'invoices', 'bank', 'matching', 'tax'] as const;
const costsTabs = ['expenses', 'assets', 'payroll', 'costing', 'margin'] as const;
const ledgerTabs = ['vouchers', 'events', 'books', 'templates', 'audit'] as const;
const reportsTabs = ['reports', 'closing', 'budget', 'balance', 'profit', 'cashflow', 'trial', 'periods'] as const;
const financeSettingsTabs = ['basic', 'accounts'] as const;

const readFlow = (p: URLSearchParams) => ({ missing: flag(p.get('missing')), q: text(p.get('q')) });
const readAr = (p: URLSearchParams) => ({ tab: oneOf(arTabs)(p.get('tab')), q: text(p.get('q')) });
const readCash = (p: URLSearchParams) => ({ tab: oneOf(cashTabs)(p.get('tab')), cash: posInt(p.get('cash')), q: text(p.get('q')) });
const readCosts = (p: URLSearchParams) => ({ tab: oneOf(costsTabs)(p.get('tab')), q: text(p.get('q')) });
const readLedger = (p: URLSearchParams) => ({
  tab: oneOf(ledgerTabs)(p.get('tab')),
  voucher: posInt(p.get('voucher')),
  status: oneOf(ledgerStatuses)(p.get('status')),
  account: text(p.get('account')),
  q: text(p.get('q')),
});
const readReports = (p: URLSearchParams) => ({ tab: oneOf(reportsTabs)(p.get('tab')), q: text(p.get('q')) });
const readSettings = (p: URLSearchParams) => ({ tab: oneOf(financeSettingsTabs)(p.get('tab')), q: text(p.get('q')) });

declare global {
  interface ErpPageParamRegistry {
    finance: ReturnType<typeof readOnly>;
    'finance-flow': ReturnType<typeof readFlow>;
    'finance-ar': ReturnType<typeof readAr>;
    'finance-cash': ReturnType<typeof readCash>;
    'finance-costs': ReturnType<typeof readCosts>;
    'finance-ledger': ReturnType<typeof readLedger>;
    'finance-reports': ReturnType<typeof readReports>;
    'finance-settings': ReturnType<typeof readSettings>;
  }
}

const financePages = {
  finance: { title: '财务概览', short: '概览', group: '财务', rank: 110, read: readOnly },
  'finance-flow': { title: '月度台账', group: '财务', rank: 120, read: readFlow },
  'finance-ar': { title: '应收应付', group: '财务', rank: 130, read: readAr },
  'finance-cash': { title: '资金发票', short: '资金', group: '财务', rank: 140, read: readCash },
  'finance-costs': { title: '费用资产工资', group: '财务', rank: 150, read: readCosts },
  'finance-ledger': { title: '凭证账簿', short: '凭证', group: '财务', rank: 160, read: readLedger },
  'finance-reports': { title: '报表结账', group: '财务', rank: 170, read: readReports },
  'finance-settings': { title: '财务设置', group: '财务', rank: 180, read: readSettings },
} as const;

pageRegistry.register(financePages);

export type FinancePageId = keyof typeof financePages;
export const isFinancePage = (id: string): id is FinancePageId => Object.hasOwn(financePages, id);
/** 财务的几页：导航和财务页签按登记表顺序派生，只定义一处 */
export const financePageIds: readonly FinancePageId[] = Object.keys(financePages).filter(isFinancePage);
