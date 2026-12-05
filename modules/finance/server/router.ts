import { Router, type Request } from 'express';
import type { Actor, RequestAuth, ProblemLog } from '../../core/server/index.js';
import type { Store } from '../../core/server/index.js';
import { route } from '../../core/server/index.js';
import type { FinanceApi } from '../shared/index.js';
// 财务的栏目叫法登记进全站叫法表：只有财务接口的报错用（server/http-errors.ts 的 userError），从路由引，前端首屏不带
import '../shared/field-names.js';
import { catchUp } from './events/catch-up.js';
import { financeActor, financeError } from './base/core.js';
import { ledgerPages, type FinanceRoutes } from './routes.js';
import { partyCashPages } from './routes-cash.js';
import { costPeriodPages } from './routes-period.js';

/** 财务挂在 /api 下的位置（装配 server/app.ts 挂在 /api/finance） */
const FINANCE_MOUNT = '/finance';

/**
 * 财务的接口（接口表 modules/finance/shared/finance-api.ts，地址按页面分在 routes.ts、routes-cash.ts、routes-period.ts，
 * 注册顺序就是匹配顺序）。每个请求先认人、要财务查看权限，不缓存，写操作要带页面凭证，再把还没记进财务的业务单据
 * 补扫进来（catch-up.ts，读不出来的单据记进出错记录 problems）。输入不合规则的交全站的出错回答
 * （server/http-errors.ts，按 shared/field-names.ts 登记的财务叫法说）。
 */
export function financeRouter(store: Store, auth: RequestAuth | undefined, problems: ProblemLog) {
  const router = Router();
  // 中间件认一次人、核过财务查看权限，记在这个请求上；各地址取操作人直接用它，不再查一次会话（要更高权限的由服务再查）
  const actors = new WeakMap<Request, Actor>();
  const actor = (req: Request) => actors.get(req) ?? financeActor(auth?.actor(req));
  router.use((req, res, next) => {
    const user = actor(req);
    actors.set(req, user);
    res.set('Cache-Control', 'no-store');
    if (!['GET', 'HEAD'].includes(req.method) && req.headers['x-erp-auth-token'] !== auth?.csrf)
      financeError('页面凭证已过期，请刷新。', 403);
    // 补扫没成功时照常往下走：要按来源单据状态核对的写入由服务自己拦（sync-health.ts）
    catchUp(store, user, problems);
    next();
  });
  const routes: FinanceRoutes = { router, on: route<FinanceApi>(router, FINANCE_MOUNT), store, actor };
  ledgerPages(routes);
  partyCashPages(routes);
  costPeriodPages(routes);
  return router;
}
