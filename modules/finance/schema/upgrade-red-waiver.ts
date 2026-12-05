import { registries } from '../../core/server/index.js';

/**
 * 凭证来源加“红票不来转成本”（red_waiver）：撤销的到货到过票、供应商不开红票，财务核对无误后把留在原材料里等红票的
 * 金额转主营业务成本，那张凭证的来源。fin_vouchers.module_source 的 CHECK 只能重建表才能改。
 * 照 SQLite 官方做法：建新表、整行连编号搬过去、删旧表、改名、重建四个索引。外键检查由执行器关掉，提交前统一查；
 * 表名不变，自增计数由执行器补回。建表照当时的样子写成字面量，以后改 finance-ledger.ts 的建表这里不跟着改
 * （modules/finance/tests/finance-upgrade-frozen-ddl.test.ts 守着）。
 */
const v32VouchersSql = `
CREATE TABLE fin_vouchers_rebuilt(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number INTEGER NOT NULL,
  date TEXT NOT NULL CHECK(date GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]' AND date(date) IS date),
  period TEXT NOT NULL REFERENCES fin_periods(period),
  description TEXT NOT NULL,
  attachment_count INTEGER NOT NULL CHECK(attachment_count BETWEEN 0 AND 10000),
  event_id INTEGER REFERENCES fin_events(id),
  reversal_of INTEGER REFERENCES fin_vouchers(id),
  status TEXT NOT NULL CHECK(status IN ('draft','pending','approved','posted','void')),
  maker_id TEXT NOT NULL,
  maker_name TEXT NOT NULL,
  approver_id TEXT,
  approver_name TEXT,
  approved_at TEXT,
  poster_id TEXT,
  poster_name TEXT,
  posted_at TEXT,
  created_at TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version>=1),
  module_source TEXT CHECK(module_source IS NULL OR module_source IN ('asset','asset_disposal','depreciation','tax','profit_close','annual_close','costing','expense','employee_advance','invoice','note','bad_debt','obligation','payroll','cash','deposit','interest','event_reversal','purchase_return','red_waiver')),
  module_id INTEGER,
  UNIQUE(period,number),
  CHECK(substr(date,1,7)=period),
  CHECK((module_source IS NULL)=(module_id IS NULL))
) STRICT;
INSERT INTO fin_vouchers_rebuilt SELECT * FROM fin_vouchers;
DROP TABLE fin_vouchers;
ALTER TABLE fin_vouchers_rebuilt RENAME TO fin_vouchers;
CREATE INDEX fin_voucher_module ON fin_vouchers(module_source,module_id);
CREATE INDEX fin_vouchers_reversal_of ON fin_vouchers(reversal_of);
CREATE UNIQUE INDEX fin_vouchers_event ON fin_vouchers(event_id) WHERE event_id IS NOT NULL AND status<>'void';
CREATE UNIQUE INDEX fin_vouchers_reversal ON fin_vouchers(reversal_of) WHERE reversal_of IS NOT NULL AND status<>'void';
`;

registries.schemaDefinitions.register('财务', {
  steps: [
    {
      version: 32,
      name: '凭证来源加“红票不来转成本”（重建凭证表）',
      up: (db) => db.exec(v32VouchersSql),
    },
  ],
});
