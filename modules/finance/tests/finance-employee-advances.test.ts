import { rows } from '../../../tests/support/table-rows.js';
// 员工借还款记到其他应收款下按员工核算的 122101、保证金挪到 122102；升级只在 1221 没用过时加这两个下级（虚构数据、内存库）
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store, many, one } from '../../core/server/index.js';
import { FinanceExpenses } from '../server/expenses/expenses.js';
import { FinanceSettings } from '../server/base/settings.js';
import { FinanceDepositsInterest } from '../server/parties/deposits-interest.js';
import { employeeAdvanceStep } from '../schema/upgrade-employee-advances.js';
import { defaultAdvanceAccount } from '../web/costs/advance-account.js';
import { maker, newSettings } from './finance-fixture.js';

const entryRow = rows.fin_entries.pick({ account_code: true, auxiliary_kind: true, auxiliary_id: true, auxiliary_name: true, description: true });
/** 一张凭证的分录 */
const entriesOf = (s: Store, voucherId: number) =>
  many(s.db, entryRow, 'SELECT account_code,auxiliary_kind,auxiliary_id,auxiliary_name,description FROM fin_entries WHERE voucher_id=? ORDER BY position', voucherId);

/** 2026-01 启用、有银行账户 1 的内存库，advance(科目, 类型, 改哪几项) 登记一笔虚构员工 E01 的 300 元借还款 */
function started() {
  const s = new Store(':memory:');
  newSettings(s, '2026-01');
  const advance = (accountCode: string, kind: 'loan' | 'repayment' = 'loan', patch: { employeeId?: string; employeeName?: string } = {}) =>
    new FinanceExpenses(s).advance(maker, {
      requestId: 'advance-' + accountCode + '-' + kind,
      date: '2026-01-05',
      accountId: 1,
      employeeId: 'E01',
      employeeName: '虚构员工',
      amount: 300,
      kind,
      description: '虚构员工借还款',
      accountCode,
      ...patch,
    });
  return { s, advance };
}

test('员工借款记到 122101：分录挂员工辅助（工号、姓名），摘要不再写员工；还款同样', () => {
  const { s, advance } = started();
  try {
    for (const kind of ['loan', 'repayment'] as const) {
      const voucher = advance('122101', kind);
      const line = entriesOf(s, voucher.header.id).find((e) => e.account_code === '122101');
      assert.deepEqual(line, { account_code: '122101', auxiliary_kind: 'employee', auxiliary_id: 'E01', auxiliary_name: '虚构员工', description: '' });
    }
  } finally {
    s.close();
  }
});

test('员工借还款：1221 有了下级就不是末级，凭证拒收；1221 下按客户核算的科目报新提示；科目不存在直接报错', () => {
  const { s, advance } = started();
  try {
    assert.throws(() => advance('1221'), /凭证科目必须为已启用的末级科目/);
    new FinanceSettings(s).saveAccount(maker, {
      account: { code: '122103', name: '虚构客户借款', category: 'asset', direction: 'debit', auxiliary: 'customer' },
      requestId: 'customer-sub',
    });
    assert.throws(() => advance('122103'), /员工借还款要用其他应收款（1221）下按员工核算或不设辅助的末级科目/);
    assert.throws(() => advance('122199'), /科目不存在/);
  } finally {
    s.close();
  }
});

test('员工借还款：工号、姓名最多 100 个字（和分录辅助一样），超了按窗口里的格子叫法说', () => {
  const { s, advance } = started();
  try {
    assert.throws(() => advance('122101', 'loan', { employeeId: 'E'.repeat(101) }), /员工工号最多 100 个字/);
    assert.throws(() => advance('122101', 'loan', { employeeName: '名'.repeat(101) }), /员工姓名最多 100 个字/);
    const line = entriesOf(s, advance('122101', 'loan', { employeeId: 'E'.repeat(100) }).header.id).find((e) => e.account_code === '122101');
    assert.equal(line?.auxiliary_id, 'E'.repeat(100));
  } finally {
    s.close();
  }
});

test('员工借还款：1221 下不设辅助的末级科目照旧，员工写进摘要', () => {
  const { s, advance } = started();
  try {
    new FinanceSettings(s).saveAccount(maker, {
      account: { code: '122104', name: '虚构备用金', category: 'asset', direction: 'debit' },
      requestId: 'plain-sub',
    });
    const line = entriesOf(s, advance('122104').header.id).find((e) => e.account_code === '122104');
    assert.equal(line?.auxiliary_kind, null);
    assert.match(line?.description ?? '', /虚构员工（E01）/);
  } finally {
    s.close();
  }
});

test('付出保证金记到 122102 存出保证金', () => {
  const { s } = started();
  try {
    const deposit = new FinanceDepositsInterest(s).deposit(maker, {
      requestId: 'deposit', kind: 'paid', partyKind: 'supplier', partyId: 1, accountId: 1, date: '2026-01-03', amount: 1000, description: '虚构保证金',
    });
    assert.ok(deposit.voucher_id);
    assert.deepEqual(entriesOf(s, deposit.voucher_id).map((e) => e.account_code), ['122102', '1002']);
  } finally {
    s.close();
  }
});

test('启用时 122101 按员工填明细（工号、姓名）能启用，合计行由明细加出；只填合计报“要按员工填”', () => {
  const opening = (auxiliary: { kind: 'employee'; id: string; name: string } | null) => [
    { accountCode: '122101', auxiliary, debit: 500, credit: 0, yearDebit: 0, yearCredit: 0 },
    { accountCode: '3001', debit: 0, credit: 500, yearDebit: 0, yearCredit: 0 },
  ];
  const enable = (s: Store, rows: ReturnType<typeof opening>) =>
    new FinanceSettings(s).enable(maker, { period: '2026-01', taxpayer: 'general', version: 1, requestId: 'enable', rows });
  const bare = new Store(':memory:');
  try {
    assert.throws(() => enable(bare, opening(null)), /科目 122101 员工借款 要按员工填辅助明细/);
  } finally {
    bare.close();
  }
  const s = new Store(':memory:');
  try {
    enable(s, opening({ kind: 'employee', id: 'E01', name: '虚构员工' }));
    const saved = many(s.db, rows.fin_opening.pick({ auxiliary_id: true, debit: true }), "SELECT auxiliary_id,debit FROM fin_opening WHERE account_code='122101' ORDER BY id");
    assert.deepEqual(saved, [{ auxiliary_id: 'E01', debit: 500 }, { auxiliary_id: null, debit: 500 }]);
  } finally {
    s.close();
  }
});

/** 把内存库退回升级前的样子：1221 没有下级、保证金模板记 1221 */
function beforeStep(s: Store) {
  s.db.exec(`DELETE FROM fin_accounts WHERE parent_code='1221';
    UPDATE fin_templates SET mapping='{"paid":"1221","received":"2241"}' WHERE name='deposit';`);
}
const children = (s: Store) => many(s.db, rows.fin_accounts.pick({ code: true }), "SELECT code FROM fin_accounts WHERE parent_code='1221' ORDER BY code").map((r) => r.code);
const depositPaid = (s: Store) =>
  one(s.db, rows.fin_templates.pick({ mapping: true }), "SELECT mapping FROM fin_templates WHERE name='deposit'")?.mapping;

test('升级：1221 已用过（做过期初、保证金或借还款）就整步不动，按“用过的科目不能加下级”办', () => {
  const s = new Store(':memory:');
  try {
    beforeStep(s);
    s.db.exec("UPDATE fin_accounts SET used=1 WHERE code='1221'");
    employeeAdvanceStep.up(s.db);
    assert.deepEqual(children(s), []);
    assert.equal(depositPaid(s), '{"paid":"1221","received":"2241"}');
  } finally {
    s.close();
  }
});

test('升级：1221 没用过就加 122101、122102，保证金模板只在仍记 1221 时改；已有下级的不动', () => {
  const s = new Store(':memory:');
  try {
    beforeStep(s);
    employeeAdvanceStep.up(s.db);
    assert.deepEqual(children(s), ['122101', '122102']);
    assert.equal(depositPaid(s), '{"paid":"122102","received":"2241"}');
    beforeStep(s);
    s.db.exec(`UPDATE fin_templates SET mapping='{"paid":"1002","received":"2241"}' WHERE name='deposit';
      INSERT INTO fin_accounts(code,parent_code,name,category,direction,enabled) VALUES('122109','1221','虚构下级','asset','debit',1);`);
    employeeAdvanceStep.up(s.db);
    assert.deepEqual(children(s), ['122109']);
    assert.equal(depositPaid(s), '{"paid":"1002","received":"2241"}');
  } finally {
    s.close();
  }
});

test('升级：1221 没用过，但收付款草稿、报销、资产、工资、预算、资金账户或别的模板还记着 1221，也整步不动', () => {
  const references = {
    收付款草稿: `INSERT INTO fin_cash_accounts(id,name,kind,account_code) VALUES(9,'虚构基本户','bank','1002');
      INSERT INTO fin_cash_documents(kind,account_id,date,amount_cents,method,description,counter_account)
        VALUES('income',9,'2026-01-05',100,'银行','虚构其他收入','1221')`,
    待审批报销: `INSERT INTO fin_expenses(employee_id,employee_name,department,date,account_code,amount_cents,description,status)
      VALUES('E01','虚构员工','虚构部门','2026-01-05','1221',100,'虚构报销','pending')`,
    固定资产: `INSERT INTO fin_assets(number,name,category,original_cents,date,months,residual_bp,department,expense_account,status)
      VALUES('A01','虚构设备','设备',100,'2026-01-01',12,0,'虚构部门','1221','active')`,
    工资: `INSERT INTO fin_payroll(period,employee_id,employee_name,department,account_code,gross,social,housing,tax,net,employer_social,employer_housing)
      VALUES('2026-01','E01','虚构员工','虚构部门','1221',0,0,0,0,0,0,0)`,
    预算: `INSERT INTO fin_budgets(period,account_code,amount_cents) VALUES('2026-01','1221',100)`,
    资金账户: `INSERT INTO fin_cash_accounts(name,kind,account_code) VALUES('虚构其他户','other','1221')`,
    人改过的模板: `UPDATE fin_templates SET mapping='{"liability":"1221"}' WHERE name='expense'`,
  };
  for (const [what, sql] of Object.entries(references)) {
    const s = new Store(':memory:');
    try {
      beforeStep(s);
      s.db.exec(sql);
      employeeAdvanceStep.up(s.db);
      assert.deepEqual(children(s), [], what);
      assert.equal(depositPaid(s), '{"paid":"1221","received":"2241"}', what);
    } finally {
      s.close();
    }
  }
});

test('员工借还款窗口默认科目：科目表里有启用的 122101 就预选，没有或停用了就空着让人选', () => {
  const account = (code: string, enabled = 1) => ({ code, enabled, leaf: 1 });
  assert.equal(defaultAdvanceAccount([account('1221'), account('122101')]), '122101');
  assert.equal(defaultAdvanceAccount([account('122101', 0)]), '');
  assert.equal(defaultAdvanceAccount([account('1221')]), '');
});
