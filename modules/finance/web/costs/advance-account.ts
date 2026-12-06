/*
 * 借还款窗口的默认科目。新库和升级后预置员工借款 122101（按员工核算），窗口默认选它；1221 升级前已用过的库没有它，窗口空着让人选。
 * 科目要在其他应收款（1221）下的规矩由服务端查（modules/finance/server/expenses/expenses.ts 的 advance）。
 */

/** 员工借款（按员工核算） */
const EMPLOYEE_ADVANCE_ACCOUNT = '122101';

/** 借还款窗口的默认科目：科目表里有启用的员工借款就选它，没有就空着 */
export function defaultAdvanceAccount(accounts: readonly { code: string; enabled: number }[]) {
  return accounts.some((a) => a.code === EMPLOYEE_ADVANCE_ACCOUNT && a.enabled) ? EMPLOYEE_ADVANCE_ACCOUNT : '';
}
