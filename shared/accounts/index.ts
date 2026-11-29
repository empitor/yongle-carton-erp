// 对外接口：别的模块只能从这里引用这个模块
import './page-routes.js';
export { KEEP_SIGNED_IN_DAYS, PASSWORD_MAX_LENGTH, passwordHint, passwordPattern } from './password-policy.js';
export {
  ACCOUNT_NOTE_MAX,
  accountApplySchema,
  accountCreateSchema,
  accountRequestKinds,
  accountUpdateSchema,
  emptyBodySchema,
  loginSchema,
  passwordChangeSchema,
  passwordForgotSchema,
  requestApproveSchema,
  setupSchema,
  superModeEnterSchema,
} from './account-input.js';
export type { AccountApi, AccountRequestView, AccountView } from './account-api.js';
