/*
 * 员工借还款用哪个科目：其他应收款（1221）下的末级科目，按员工核算或不设辅助。新库和升级后预置员工借款 122101（按员工核算），
 * 借还款窗口默认选它；1221 升级前已用过的库没有它，窗口空着让人选。服务端（expenses.ts 的 advance）和窗口都引这里。
 */

/** 其他应收款：员工借还款的科目要在它下面 */
export const OTHER_RECEIVABLE_ACCOUNT = '1221';
/** 员工借款（按员工核算） */
const EMPLOYEE_ADVANCE_ACCOUNT = '122101';

/** 借还款窗口的默认科目：科目表里有启用的员工借款就选它，没有就空着 */
export function defaultAdvanceAccount(accounts: readonly { code: string; enabled: number }[]) {
  return accounts.some((a) => a.code === EMPLOYEE_ADVANCE_ACCOUNT && a.enabled) ? EMPLOYEE_ADVANCE_ACCOUNT : '';
}
