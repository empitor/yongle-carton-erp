// 使用手册各章给谁看，只有这一张表：“使用说明”页（GET /api/guide）和助手的 guide.read 都经 user-manual.ts 的
// readManualFor 在服务端按它筛。规则（2026-11-28 定）：一章讲的页面这个账号能打开，就给这一章；
// 没权限的章对这个账号就当不存在。表里没有的章谁都不给，手册每个二级标题都要在表里（tests/assistant/assistant-guide.test.ts 守着）。
import type { UserManual } from '../shared/index.js';
import { financeOnlyAccount, financeViewer, superAdminAccount } from '../../core/shared/index.js';
import type { Actor } from '../../core/server/index.js';

/** 几类读者，各用现成的账号规则判断（都在 modules/core/shared/account-scope.ts，前端导航用的是同几条） */
const readers = {
  /** 所有登录的账号 */
  everyone: () => true,
  /** 不是纯财务账号的（出纳看不到业务页面） */
  business: (actor: Actor) => !financeOnlyAccount(actor),
  /** 能进财务页的 */
  finance: financeViewer,
  /** 管理员：超级管理员账号，本机管理员也是 */
  admin: superAdminAccount,
} satisfies Record<string, (actor: Actor) => boolean>;
type Reader = keyof typeof readers;

/** 每章给谁：键是手册的二级标题，顺序照手册 */
export const chapterReaders: ReadonlyMap<string, Reader> = new Map<string, Reader>([
  ['登录和账号', 'everyone'],
  ['认识页面', 'everyone'],
  ['今日', 'business'],
  ['收件箱', 'business'],
  ['接单（客户订单）', 'business'],
  ['客户和产品', 'business'],
  ['采购订货', 'business'],
  ['到货', 'business'],
  ['生产', 'business'],
  ['送货', 'business'],
  ['改已生效的单据', 'business'],
  ['单据导出和模板', 'business'],
  ['库存', 'business'],
  ['AI 助手', 'everyone'],
  ['归档和删除', 'business'],
  ['常见问题', 'everyone'],
  ['财务', 'finance'],
  ['管理员：账号管理', 'admin'],
  ['管理员：设置', 'admin'],
  ['管理员：超级管理员模式', 'admin'],
  ['管理员：删除', 'admin'],
  ['管理员：在服务器本机登录', 'admin'],
  ['备份', 'admin'],
]);

/** 只留这个账号能看的章；表里没有的章谁都不给 */
export function chaptersFor(manual: UserManual, actor: Actor): UserManual {
  return {
    ...manual,
    sections: manual.sections.filter((s) => {
      const reader = chapterReaders.get(s.title);
      return reader !== undefined && readers[reader](actor);
    }),
  };
}
