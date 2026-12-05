import { rows } from '../schema/rows.js';
// 初始化（连财务一起清）时财务清空自己的表（登记接口见 modules/core/server/records/deletion-rules.ts）。由本模块的 index.ts 引入。
import { count, many, registerReset, registries } from '../../core/server/index.js';

registerReset({
  module: '财务',
  priority: 60,
  tables: {
    fin_report_snapshots: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_report_snapshots'),
      clear: (db) => db.exec('DELETE FROM fin_report_snapshots'),
    },
    fin_budgets: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_budgets'),
      clear: (db) => db.exec('DELETE FROM fin_budgets'),
    },
    fin_period_jobs: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_period_jobs'),
      clear: (db) => db.exec('DELETE FROM fin_period_jobs'),
    },
    fin_cost_sales: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_cost_sales'),
      clear: (db) => db.exec('DELETE FROM fin_cost_sales'),
    },
    fin_inventory_costs: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_inventory_costs'),
      clear: (db) => db.exec('DELETE FROM fin_inventory_costs'),
    },
    fin_payroll: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_payroll'),
      clear: (db) => db.exec('DELETE FROM fin_payroll'),
    },
    fin_depreciation: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_depreciation'),
      clear: (db) => db.exec('DELETE FROM fin_depreciation'),
    },
    fin_assets: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_assets'),
      clear: (db) => db.exec('DELETE FROM fin_assets'),
    },
    fin_expenses: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_expenses'),
      clear: (db) => db.exec('DELETE FROM fin_expenses'),
    },
    fin_invoice_links: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_invoice_links'),
      clear: (db) => db.exec('DELETE FROM fin_invoice_links'),
    },
    fin_invoices: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_invoices'),
      clear: (db) => db.exec('DELETE FROM fin_invoices'),
    },
    fin_attachments: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_attachments'),
      clear: (db) => db.exec('DELETE FROM fin_attachments'),
    },
    fin_notes: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_notes'),
      clear: (db) => db.exec('DELETE FROM fin_notes'),
    },
    fin_bank_matches: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_bank_matches'),
      clear: (db) => db.exec('DELETE FROM fin_bank_matches'),
    },
    fin_bank_rows: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_bank_rows'),
      clear: (db) => db.exec('DELETE FROM fin_bank_rows'),
    },
    fin_statements: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_statements'),
      clear: (db) => db.exec('DELETE FROM fin_statements'),
    },
    fin_interest: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_interest'),
      clear: (db) => db.exec('DELETE FROM fin_interest'),
    },
    fin_deposit_actions: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_deposit_actions'),
      clear: (db) => db.exec('DELETE FROM fin_deposit_actions'),
    },
    fin_deposits: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_deposits'),
      clear: (db) => db.exec('DELETE FROM fin_deposits'),
    },
    fin_installments: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_installments'),
      clear: (db) => db.exec('DELETE FROM fin_installments'),
    },
    fin_allocations: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_allocations'),
      clear: (db) => db.exec('DELETE FROM fin_allocations'),
    },
    fin_bad_debts: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_bad_debts'),
      clear: (db) => db.exec('DELETE FROM fin_bad_debts'),
    },
    fin_cash_documents: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_cash_documents'),
      clear: (db) => db.exec('DELETE FROM fin_cash_documents'),
    },
    fin_cash_accounts: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_cash_accounts'),
      clear: (db) => db.exec('DELETE FROM fin_cash_accounts'),
    },
    fin_obligations: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_obligations'),
      clear: (db) => db.exec('DELETE FROM fin_obligations'),
    },
    fin_source_observations: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_source_observations'),
      clear: (db) => db.exec('DELETE FROM fin_source_observations'),
    },
    fin_entries: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_entries'),
      clear: (db) => db.exec('DELETE FROM fin_entries'),
    },
    fin_vouchers: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_vouchers'),
      clear: (db) => db.exec('DELETE FROM fin_vouchers'),
    },
    fin_event_lines: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_event_lines'),
      clear: (db) => db.exec('DELETE FROM fin_event_lines'),
    },
    fin_events: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_events'),
      clear: (db) => db.exec('DELETE FROM fin_events'),
    },
    fin_opening: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_opening'),
      clear: (db) => db.exec('DELETE FROM fin_opening'),
    },
    fin_periods: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_periods'),
      clear: (db) => db.exec('DELETE FROM fin_periods'),
    },
    // 账期和税率按往来单位记，业务清空了这些单位也就没了，一起清。
    fin_party_terms: {
      count: (db) => count(db, 'SELECT COUNT(*) AS n FROM fin_party_terms'),
      clear: (db) => db.exec('DELETE FROM fin_party_terms'),
    },
  },
  // 科目表和设置本身保留：清掉启用月份、科目的“用过”标记
  after(store) {
    store.db.exec('UPDATE fin_settings SET start_period=NULL,version=version+1 WHERE start_period IS NOT NULL');
    store.db.exec('UPDATE fin_accounts SET used=0 WHERE used=1');
  },
  protectedRows: (store) =>
    many(
      store.db,
      rows.fin_periods.pick({ period: true, version: true }),
      "SELECT period,version FROM fin_periods WHERE status='closed' ORDER BY period",
    ).map(({ period, version }) => ({ key: period, version })),
});

registries.operationLabels.register('财务', {
  resources: [
    ['/finance/vouchers', '凭证'],
    ['/finance/cash', '收付款'],
    ['/finance/invoices', '发票'],
    ['/finance/closing', '结账'],
    ['/finance/reports', '财务报表'],
    ['/finance/settings', '财务设置'],
    ['/finance/payroll', '工资'],
    ['/finance/assets', '固定资产'],
    ['/finance/expenses', '费用'],
    ['/finance/bank', '银行流水'],
    ['/finance', '财务'],
  ],
});
