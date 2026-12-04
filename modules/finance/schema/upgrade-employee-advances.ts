import type { DatabaseSync } from 'node:sqlite';
import { exists, registries } from '../../core/server/index.js';

const EMPLOYEE_ADVANCE_VERSION = 30;

/**
 * 1221 还被别处记着（还没出凭证所以 used 仍是 0）：分录和期初、收付款单的对方科目（含草稿）、报销和费用单、
 * 固定资产的费用科目、工资、预算、资金账户，和模板里除“付出保证金”以外的任何一项。加了下级 1221 就不是末级，
 * 这些草稿确认、模板保存时会被拒，所以有一处就整步不动。
 */
const OTHER_REFERENCES = `
  EXISTS(SELECT 1 FROM fin_entries WHERE account_code='1221')
  OR EXISTS(SELECT 1 FROM fin_opening WHERE account_code='1221')
  OR EXISTS(SELECT 1 FROM fin_cash_documents WHERE counter_account='1221')
  OR EXISTS(SELECT 1 FROM fin_expenses WHERE account_code='1221')
  OR EXISTS(SELECT 1 FROM fin_assets WHERE expense_account='1221')
  OR EXISTS(SELECT 1 FROM fin_payroll WHERE account_code='1221')
  OR EXISTS(SELECT 1 FROM fin_budgets WHERE account_code='1221')
  OR EXISTS(SELECT 1 FROM fin_cash_accounts WHERE account_code='1221')
  OR EXISTS(SELECT 1 FROM fin_templates t, json_tree(t.mapping) j
    WHERE j.atom='1221' AND NOT (t.name='deposit' AND j.fullkey='$.paid'))`;

/**
 * 员工借还款开员工辅助：其他应收款 1221 下加 122101 员工借款（按员工核算）和 122102 存出保证金，
 * 付出保证金的记账模板从 1221 改记 122102（1221 有了下级就不是末级，凭证、期初都不能再用它）。
 * 只在 1221 存在、启用、没用过（used=0）、还没有下级、别处也没记着它（OTHER_REFERENCES）时做；不满足的照
 * “已用过的科目不能加下级”整步不动，借还款窗口就不预选科目。模板只改仍记 1221 的，不加版本号（和新库预置的一样）。
 * 新库的预置见 seed.ts，两边要完全一样。编号、名字写成字面量：已发布的步骤不随代码里的常量变。
 */
export const employeeAdvanceStep = {
  version: EMPLOYEE_ADVANCE_VERSION,
  name: '其他应收款下加员工借款（按员工核算）、存出保证金，付出保证金改记存出保证金',
  up(db: DatabaseSync) {
    const free = exists(
      db,
      `SELECT 1 FROM fin_accounts WHERE code='1221' AND enabled=1 AND used=0
        AND NOT EXISTS(SELECT 1 FROM fin_accounts WHERE parent_code='1221')
        AND NOT (${OTHER_REFERENCES})`,
    );
    if (!free) return;
    db.exec(`INSERT INTO fin_accounts(code,parent_code,name,category,direction,cash_kind,auxiliary,enabled) VALUES
        ('122101','1221','员工借款','asset','debit',NULL,'employee',1),
        ('122102','1221','存出保证金','asset','debit',NULL,NULL,1);
      UPDATE fin_templates SET mapping=json_set(mapping,'$.paid','122102')
        WHERE name='deposit' AND json_extract(mapping,'$.paid')='1221';`);
  },
};

registries.schemaDefinitions.register('财务', { steps: [employeeAdvanceStep] });
