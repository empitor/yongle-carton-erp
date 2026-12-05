import { Router, type Request } from 'express';
import type { Store } from '../../core/server/index.js';
import type { RequestAuth } from '../../core/server/index.js';
import type { ImportManager } from '../../import/server/index.js';
import { AppError, requireLocalAdministrator, route, splitPassword, viaEntry } from '../../core/server/index.js';
import { AUDIT_SOURCE } from '../../core/shared/index.js';
import {
  managementSchemas,
  pageWorkspaceActionSchema,
  resetPreviewQuerySchema,
  resetRequestSchema,
  type DataManagementApi,
} from '../shared/index.js';
import { DataManagementService } from './data-management-service.js';
import { manageWorkspaces } from './workspace-management.js';
import { BusinessReset } from './business-reset.js';

/** 数据管理挂在 /api 下的位置（装配 server/app.ts 挂在 /api/management） */
const MANAGEMENT_MOUNT = '/management';

/*
 * 数据管理的接口（只给本机管理员，接口表 modules/admin/shared/data-management-api.ts）：列表、执行命令、初始化和它的预览、
 * 识别文件的列表和复制、打开。只取参数、认人、调服务；页面凭证由装配层对写接口统一检查。
 */
export function dataManagementRouter(store: Store, auth: RequestAuth, imports?: ImportManager) {
  const router = Router(),
    on = route<DataManagementApi>(router, MANAGEMENT_MOUNT),
    service = new DataManagementService(store);
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    requireLocalAdministrator(auth.actor(req));
    // 页面凭证由装配层对所有写接口统一检查（server/http-guards.ts，RequestAuth.requireCsrf）
    next();
  });
  // 中间件已核过本机管理员，这里取出账号（同一个判断）
  const admin = (req: Request) => requireLocalAdministrator(auth.actor(req));
  // 初始化、识别文件的复制和打开只有数据管理窗口用，审计记成数据管理；/execute 也被别的页面借用，由服务按命令里的标记分
  const dataManager = (req: Request) => viaEntry(admin(req), AUDIT_SOURCE.dataManagement);
  const workspaces = () => imports ?? workspacesMissing();

  on('GET /management/records', ({ query, req }) => {
    const { module, ...page } = managementSchemas.recordsQuery.parse(query);
    return service.list(module, auth.actor(req), page);
  });
  on('GET /management/refs', ({ query, req }) => {
    const { module, ...search } = managementSchemas.refsQuery.parse(query);
    return service.refs(module, auth.actor(req), search);
  });
  on('GET /management/reset-preview', ({ query, req }) => {
    const q = resetPreviewQuerySchema.parse(query);
    return new BusinessReset(store).preview(q.scope, admin(req), { clearClosedFinance: q.clearClosedFinance === '1' });
  });
  on('POST /management/reset', async ({ body, req }) => {
    // 本人密码单独拿出来交给验密码（本机管理员也要；限流、登录记录和删除确认同一套），验过才清；其余在这里按结构校验一次
    const { password, input } = splitPassword(body);
    const request = resetRequestSchema.parse(input);
    await auth.verifyPassword(req, password);
    // 验密码要排队算哈希：空当里可能退出、被停用，按现在的身份再认一次本机管理员
    return new BusinessReset(store, imports).execute(request, dataManager(req));
  });
  on('POST /management/execute', ({ body, req }) => service.execute(body, auth.actor(req), auth.sessionBinding(req)));
  on('GET /management/workspaces', () => workspaces().workspaceLists());
  on('POST /management/workspaces', ({ body, req }) => {
    // 本机管理员已在上面的中间件里核过
    const actor = dataManager(req),
      manager = workspaces();
    // 页面上的归档、恢复、删除走 AI 导入的地址（/api/ai/imports/batch、delete-many），这里只留复制和打开
    pageWorkspaceActionSchema.parse(body);
    return manageWorkspaces(store, manager, body, actor, auth.sessionBinding(req));
  });
  return router;
}

/** 装配没传识别导入（ImportManager）时，识别文件的两个地址回 503 */
function workspacesMissing(): never {
  throw new AppError('工作区未配置。', 503);
}
