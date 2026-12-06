import { rows } from '../../schema/rows.js';
import { z } from 'zod';
import { dateSchema } from '../../../core/shared/index.js';
import { count, isSuperMode, many, one, type Actor } from '../../../core/server/index.js';
import { checkVersion, financeActor, financeAudit, financeError, financeWrite } from '../base/core.js';
import { FinanceService } from '../ledger/finance-service.js';
import { FinanceSettlements } from '../cash/settlements.js';

/** 其他应收款：员工借还款的科目要在它下面（借还款窗口的默认科目在 modules/finance/web/costs/advance-account.ts） */
const OTHER_RECEIVABLE_ACCOUNT = '1221';
import { financeTemplate } from '../base/template.js';
import { dateOrder, STATUS_FILTER_MAX, entry, id, pageQuery, row } from '../base/query.js';
import { voucherRecordSchema } from '../ledger/voucher-read.js';
import { employeeAdvanceBody, expenseBody, expenseTransitionBody } from '../../shared/finance-bodies-costs.js';

/** 分录摘要最多 200 字（员工借还款没有员工辅助核算时，员工写进摘要） */
const ENTRY_DESCRIPTION_MAX = 200;
/** 已知员工一行：工号、姓名 */
const knownEmployee = z.object({ id: z.string(), name: z.string() });
/** 费用单每个动作把状态改成什么、要求原来是什么 */
const transitions = {
  submit: { from: 'draft', to: 'pending' },
  approve: { from: 'pending', to: 'approved' },
  reject: { from: 'pending', to: 'rejected' },
  pay: { from: 'approved', to: 'paid' },
} as const;
type ExpenseRow = z.output<typeof rows.fin_expenses>;

export class FinanceExpenses extends FinanceService {
  list(actor: Actor | null, raw: unknown) {
    financeActor(actor);
    const q = z
      .object({
        status: z.string().max(STATUS_FILTER_MAX).optional(),
        employeeId: z.string().max(100).optional(),
        from: dateSchema.optional(),
        to: dateSchema.optional(),
      })
      .parse(raw);
    const listSql = `SELECT * FROM fin_expenses WHERE (? IS NULL OR status=?)
      AND (? IS NULL OR employee_id=?) AND date BETWEEN ? AND ?`;
    const listValues = [
      q.status ?? null,
      q.status ?? null,
      q.employeeId ?? null,
      q.employeeId ?? null,
      q.from ?? '0000-01-01',
      q.to ?? '9999-12-31',
    ];
    return pageQuery(raw, {
      count: () => count(this.db, 'SELECT count(*) FROM (' + listSql + ')', ...listValues),
      read: (oldest, limit, offset) => many(
        this.db, rows.fin_expenses,
        'SELECT * FROM (' + listSql + ') ' +
          dateOrder(oldest) + ' LIMIT ? OFFSET ?',
        ...listValues, limit, offset,
      ),
    });
  }
  /**
   * 已知员工（凭证窗、启用期初里按员工记的科目给工号下拉提示）：启用期初和凭证分录（员工借还款等）按员工记过的、费用报销单上的；
   * 有结账权限的再加工资表里的（工资的员工明细本来就要结账权限）。工号和姓名一对一行，同一工号写过两种姓名就两行。
   */
  employees(actor: Actor | null) {
    const user = financeActor(actor);
    const payroll = isSuperMode(user) || user.permissions.includes('finance:close');
    if (payroll)
      return many(
        this.db,
        knownEmployee,
        `SELECT auxiliary_id AS id, auxiliary_name AS name FROM fin_opening WHERE auxiliary_kind='employee'
         UNION SELECT auxiliary_id, auxiliary_name FROM fin_entries WHERE auxiliary_kind='employee'
         UNION SELECT employee_id, employee_name FROM fin_expenses
         UNION SELECT employee_id, employee_name FROM fin_payroll
         ORDER BY id, name`,
      );
    return many(
      this.db,
      knownEmployee,
      `SELECT auxiliary_id AS id, auxiliary_name AS name FROM fin_opening WHERE auxiliary_kind='employee'
       UNION SELECT auxiliary_id, auxiliary_name FROM fin_entries WHERE auxiliary_kind='employee'
       UNION SELECT employee_id, employee_name FROM fin_expenses
       ORDER BY id, name`,
    );
  }
  save(actor: Actor | null, raw: unknown) {
    const user = financeActor(actor, 'finance:edit');
    const v = expenseBody.parse(raw);
    return financeWrite(this.store, user, { action: 'expenses.save', input: v, result: rows.fin_expenses }, () => {
      const before = v.id ? row(this.db, 'fin_expenses', v.id) : null;
      this.ledger.openPeriod(user, v.date);
      if (before) {
        checkVersion(before, v.version ?? 0);
        if (!['draft', 'rejected'].includes(before.status)) financeError('该费用状态不可编辑。');
      }
      const args = [
        v.employeeId,
        v.employeeName,
        v.department,
        v.date,
        v.accountCode,
        v.amount,
        v.description,
        v.invoiceId ?? null,
        v.attachmentId ?? null,
      ];
      const key =
        v.id ??
        Number(
          this.db
            .prepare(
              `INSERT INTO fin_expenses(employee_id,employee_name,department,date,account_code,amount_cents,
        description,invoice_id,attachment_id,status) VALUES(?,?,?,?,?,?,?,?,?,'draft')`,
            )
            .run(...args).lastInsertRowid,
        );
      if (before)
        this.db
          .prepare(
            `UPDATE fin_expenses SET employee_id=?,employee_name=?,department=?,date=?,account_code=?,amount_cents=?,
        description=?,invoice_id=?,attachment_id=?,status='draft',version=version+1 WHERE id=?`,
          )
          .run(...args, key);
      const after = row(this.db, 'fin_expenses', key);
      financeAudit(this.store, user, { action: 'save', entity: 'fin_expenses', id: key, before, after });
      return after;
    });
  }
  transition(actor: Actor | null, rawId: unknown, raw: unknown) {
    const key = id.parse(rawId);
    const v = expenseTransitionBody.parse(raw);
    const permission = v.action === 'pay' ? 'finance:cash' : v.action === 'submit' ? 'finance:edit' : 'finance:approve';
    const user = financeActor(actor, permission);
    const input = { ...v, key };
    return financeWrite(this.store, user, { action: 'expenses.transition', input, result: rows.fin_expenses }, () => {
      const before = row(this.db, 'fin_expenses', key);
      checkVersion(before, v.version);
      const step = transitions[v.action];
      if (before.status !== step.from) financeError('费用单当前状态不允许此操作。', 409);
      this.ledger.openPeriod(user, v.date ?? before.date);
      let voucher = before.voucher_id,
        cash = before.cash_id;
      if (v.action === 'reject' && !v.reason) financeError('请填写驳回原因。');
      if (v.action === 'approve') {
        const amount = before.amount_cents;
        voucher = this.ledger.createLinked(
          user,
          'expense',
          key,
          {
            requestId: v.requestId,
            date: before.date,
            description: before.description,
            entries: [
              entry(before.account_code, amount, 0),
              entry(financeTemplate(this.store, 'expense')('liability'), 0, amount),
            ],
          },
          permission,
        ).header.id;
      }
      if (v.action === 'pay') cash = this.pay(user, before, v);
      this.db
        .prepare('UPDATE fin_expenses SET status=?,voucher_id=?,cash_id=?,version=version+1 WHERE id=?')
        .run(step.to, voucher, cash, key);
      const after = row(this.db, 'fin_expenses', key);
      financeAudit(this.store, user, {
        action: v.action,
        entity: 'fin_expenses',
        id: key,
        before,
        after: { ...after, reason: v.reason },
      });
      return after;
    });
  }
  /** 付款：费用凭证要已记账，出一张其他支出的资金单（冲费用凭证贷方的应付）并确认，返回资金单编号 */
  private pay(user: Actor, before: ExpenseRow, v: z.output<typeof expenseTransitionBody>) {
    if (!v.accountId || !v.date || v.date < before.date) financeError('请填写合法付款账户及日期。');
    const accrued = this.ledger.get(user, before.voucher_id);
    if (accrued.header.status !== 'posted') financeError('请先记账费用凭证。');
    const service = new FinanceSettlements(this.store);
    const saved = service.writeCash(user, {
      requestId: v.requestId,
      kind: 'outlay',
      accountId: v.accountId,
      date: v.date,
      amount: before.amount_cents,
      method: '其他',
      description: before.description,
      counterAccount: String(accrued.entries.find((e) => Number(e.credit) > 0)?.account_code),
      cashFlow: '支付其他经营活动现金',
    });
    service.confirm(user, saved.id, {
      version: 1,
      requestId: 'expense-pay:' + before.id + ':' + v.version,
    });
    return saved.id;
  }
  advance(actor: Actor | null, raw: unknown) {
    const user = financeActor(actor, 'finance:cash');
    const v = employeeAdvanceBody.parse(raw);
    return financeWrite(this.store, user, { action: 'expenses.advance', input: v, result: voucherRecordSchema }, () => {
      const account = row(this.db, 'fin_cash_accounts', v.accountId);
      if (!account.enabled) financeError('员工借还款须使用启用的资金账户。');
      const subject = one(this.db, rows.fin_accounts.pick({ auxiliary: true }), 'SELECT auxiliary FROM fin_accounts WHERE code=?', v.accountCode);
      if (!subject) financeError('科目不存在。');
      // 是不是末级由凭证校验（只收末级科目）把关；这里管在不在其他应收款下、辅助是员工或不设
      if (!v.accountCode.startsWith(OTHER_RECEIVABLE_ACCOUNT) || (subject.auxiliary !== null && subject.auxiliary !== 'employee'))
        financeError(`员工借还款要用其他应收款（${OTHER_RECEIVABLE_ACCOUNT}）下按员工核算或不设辅助的末级科目。`);
      const employee =
          subject.auxiliary === 'employee' ? { kind: 'employee' as const, id: v.employeeId, name: v.employeeName } : null,
        employeeDetail = employee ? '' : `员工：${v.employeeName}（${v.employeeId}）`.slice(0, ENTRY_DESCRIPTION_MAX),
        bank = account.account_code;
      const entries =
        v.kind === 'loan'
          ? [
              { ...entry(v.accountCode, v.amount, 0, employee), description: employeeDetail },
              entry(bank, 0, v.amount, null, '员工借款'),
            ]
          : [
              entry(bank, v.amount, 0, null, '员工还款'),
              { ...entry(v.accountCode, 0, v.amount, employee), description: employeeDetail },
            ];
      const voucher = this.ledger.createLinked(
        user,
        'employee_advance',
        v.accountId,
        { requestId: v.requestId, date: v.date, description: v.description, entries },
        'finance:cash',
      );
      financeAudit(this.store, user, {
        action: v.kind,
        entity: 'fin_vouchers',
        id: voucher.header.id,
        before: null,
        after: { employeeId: v.employeeId, employeeName: v.employeeName, accountId: v.accountId },
      });
      return voucher;
    });
  }
}
