// 已知员工（GET /finance/employees，modules/finance/server/expenses/expenses.ts 的 employees）：凭证窗按员工记的科目给工号提示。
// 期初、凭证分录、报销单里出现过的都算；工资表里的只给有结账权限的。虚构数据、内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageActor } from '../../../tests/support/actor-fixture.js';
import { Store } from '../../core/server/index.js';
import { FinanceExpenses } from '../server/expenses/expenses.js';
import { maker, newSettings } from './finance-fixture.js';

/** 只有查看、制单权限的财务账号（没有结账权限） */
const clerk = pageActor({ id: 'clerk', name: '虚构会计', permissions: ['finance:view', 'finance:edit'] });

function seeded() {
  const s = new Store(':memory:');
  newSettings(s, '2026-01');
  const expenses = new FinanceExpenses(s);
  // 员工借款：凭证分录挂员工辅助
  expenses.advance(maker, {
    requestId: 'advance',
    date: '2026-01-05',
    accountId: 1,
    employeeId: 'E02',
    employeeName: '虚构乙',
    amount: 300,
    kind: 'loan',
    description: '虚构借款',
    accountCode: '122101',
  });
  s.db
    .prepare(
      "INSERT INTO fin_opening(account_code,auxiliary_kind,auxiliary_id,auxiliary_name,debit,credit,year_debit,year_credit) VALUES('122101','employee','E01','虚构甲',100,0,0,0)",
    )
    .run();
  s.db
    .prepare(
      "INSERT INTO fin_expenses(employee_id,employee_name,department,date,account_code,amount_cents,description,status) VALUES('E03','虚构丙','虚构部门','2026-01-06','5602',500,'虚构报销','draft')",
    )
    .run();
  s.db
    .prepare(
      "INSERT INTO fin_payroll(period,employee_id,employee_name,department,account_code,gross,social,housing,tax,net,employer_social,employer_housing) VALUES('2026-01','E04','虚构丁','虚构部门','5602',100,0,0,0,100,0,0)",
    )
    .run();
  return { s, expenses };
}

test('期初、凭证分录（员工借还款）、报销单、工资表里的员工都列出来，按工号排，同一对只出一次', () => {
  const { s, expenses } = seeded();
  try {
    assert.deepEqual(expenses.employees(maker), [
      { id: 'E01', name: '虚构甲' },
      { id: 'E02', name: '虚构乙' },
      { id: 'E03', name: '虚构丙' },
      { id: 'E04', name: '虚构丁' },
    ]);
  } finally {
    s.close();
  }
});

test('没有结账权限的看不到只在工资表里出现的员工（工资的员工明细要结账权限）', () => {
  const { s, expenses } = seeded();
  try {
    assert.deepEqual(
      expenses.employees(clerk).map((e) => e.id),
      ['E01', 'E02', 'E03'],
    );
    assert.throws(() => expenses.employees({ ...clerk, permissions: [] }), /没有执行此操作的权限/);
  } finally {
    s.close();
  }
});
