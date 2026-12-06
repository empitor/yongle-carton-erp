/** 新设密码的规则，前后端共用。只在建号、申请、改密时检查，已有密码照常能登录。 */
const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;
/** 从域名登录时勾了“自动登录”，这次会话管几天（登录页的勾选文字也说这个数）；本机入口没有这个勾 */
export const KEEP_SIGNED_IN_DAYS = 7;
export const passwordHint = `至少 ${PASSWORD_MIN_LENGTH} 位，要有大写和小写字母`;
/** 新密码的规则：输入框的 pattern 直接用它，服务端的 passwordAllowed 也按它查，两端是同一条。 */
export const passwordPattern = `(?=.*[a-z])(?=.*[A-Z]).{${PASSWORD_MIN_LENGTH},${PASSWORD_MAX_LENGTH}}`;
/** 整串按 passwordPattern 查；s 让“.”也认换行，只看长度和有没有大小写字母 */
const passwordRule = new RegExp('^(?:' + passwordPattern + ')$', 's');

export function passwordAllowed(password: string) {
  return passwordRule.test(password);
}
