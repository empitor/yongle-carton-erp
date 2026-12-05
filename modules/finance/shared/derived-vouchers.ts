import type { FinancePermission } from '../../core/shared/index.js';

/**
 * 来源功能生成的凭证（撤回、红冲在来源页面，服务端 modules/finance/server/ledger/derived-vouchers.ts）
 * 按凭证的 module_source 要哪个权限：和生成时一样。保证金下面还挂着退回、转抵的凭证，转抵要的不一样，
 * 见 derivedVoucherPermission；服务端拦不拦、来源详情给不给“撤回 / 红字冲销”都按它。
 */
export const derivedVoucherPermissions = {
  deposit: 'finance:cash',
  note: 'finance:cash',
  interest: 'finance:edit',
  bad_debt: 'finance:edit',
  asset_disposal: 'finance:edit',
  expense: 'finance:edit',
  purchase_return: 'finance:edit',
} as const satisfies Record<string, FinancePermission>;

export type DerivedVoucherSource = keyof typeof derivedVoucherPermissions;

/**
 * 撤回、红冲这张来源凭证要的权限，和生成时一样：按来源查上表，只有保证金转抵货款
 * （凭证来源的 record.kind 是 deposit_apply，见 voucher-read.ts 的 financeRecordSql）冲的是往来，生成要记账权限，
 * 撤回、红冲也要；保证金本身和退回是收付款权限。
 */
export function derivedVoucherPermission(
  source: DerivedVoucherSource,
  recordKind: string | null | undefined,
): FinancePermission {
  return source === 'deposit' && recordKind === 'deposit_apply' ? 'finance:edit' : derivedVoucherPermissions[source];
}

/** 凭证来源是来源功能生成的（能在来源页面撤回、红冲） */
export function isDerivedVoucherSource(source: string | null): source is DerivedVoucherSource {
  return source !== null && Object.hasOwn(derivedVoucherPermissions, source);
}
