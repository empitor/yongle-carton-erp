import '../shared/business-pages/index.js';
import '../shared/business-management/index.js';
import './database.js';
import { createOrder, salesRouters } from '../modules/sales/server/index.js';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { pageProblemRouter, proxyIngress, registries, requirePermission, requireSuperAdminAccount, requireSuperModeFor, route, type Deployment, type ProblemLog, type Store } from '../modules/core/server/index.js';
import { userManualRouter } from '../modules/system/server/index.js';
import { operationsForApp } from '../modules/operations/server/index.js';
import { workbenchRouter } from '../modules/overview/server/index.js';
import { installRequestGuards } from './http-guards.js';
import { apiErrorHandler } from './http-errors.js';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { AiSettingsManager } from '../modules/ai/server/index.js';
import { aiSettingsRouter } from '../modules/ai/server/index.js';
import { importRouter } from '../modules/import/server/index.js';
import { ImportManager } from '../modules/import/server/index.js';
import type { AuthManager } from '../modules/accounts/server/index.js';
import { promptModuleListRouter, promptPresets, promptSettingsRouter } from '../modules/ai/server/index.js';
import type { PromptPresetManager } from '../modules/ai/server/index.js';
import type { PromptModuleId } from '../modules/ai/shared/index.js';
import type { ImportExecutionService } from '../modules/import/server/index.js';
import { inboxRouter, type BotManager } from '../modules/inbox/server/index.js';
import { flowServerForApp } from '../modules/flow/server/index.js';
import { financeRouter } from '../modules/finance/server/index.js';
import { documentsRouter } from '../modules/documents/server/index.js';
import { receiptSourceRouter } from '../modules/import/server/index.js';
import type { AssistantManager } from '../modules/assistant/server/index.js';
import { assistantRouter } from '../modules/assistant/server/index.js';
import { dataManagementRouter } from '../modules/admin/server/index.js';
import { deletionRouter, lifecycleRouter } from '../modules/lifecycle/server/index.js';
import { APP_VERSION, type DiagnosticsApi } from '../modules/core/shared/index.js';
import '../modules/system/shared/index.js';
import { SERVICE_APP_NAME } from './local-service.js';

type AppOptions = {
  aiSettings?: AiSettingsManager;
  imports?: ImportManager;
  /** 识别结果确认后写进业务库（正式导入的预览、执行）：给了才挂这两条地址，助手用的是同一个 */
  execution?: ImportExecutionService;
  auth?: AuthManager;
  deployment?: Deployment;
  bots?: BotManager;
  assistant?: AssistantManager;
  /** 三个提示词模块各自的管理器：挂提示词设置页的地址，和交给助手、识别导入的是同一张表 */
  promptModules?: Record<PromptModuleId, PromptPresetManager>;
  /** 出错记录库（必传，测试给内存库）：请求失败由请求守卫记，页面报错走 /api/diagnostics，财务补扫跳过的单据也记在这里 */
  problems: ProblemLog;
};

/** 不带登录的实例（只有测试这样建）没有账号：收件箱的写地址都要登录，处理人写不进去，用不上名字 */
const NO_ACCOUNTS: Parameters<typeof inboxRouter>[1]['accounts'] = { listAccounts: () => [] };

// 出错记录里叫“查看服务状态”，地址记 /api/health
registries.operationLabels.register('装配', { resources: [['/health', '服务状态']] });

/** 健康检查：从域名进来的只回 ok，版本号、进程号不对外（停服务、启动、打补丁的脚本都走本机端口） */
function healthRoute(app: Express, deployment: Deployment | undefined) {
  const health = express.Router();
  route<DiagnosticsApi>(health)('GET /health', ({ req }): DiagnosticsApi['GET /health']['response'] =>
    proxyIngress(req, deployment)
      ? { ok: true }
      : {
          ok: true,
          app: SERVICE_APP_NAME,
          version: APP_VERSION,
          processId: process.pid,
          mode: deployment ? '服务器部署版' : '本机开发验收版',
          database: 'SQLite',
        },
  );
  app.use('/api', health);
}

/** 提示词只有这一套地址：/api/ai/prompt-modules 列模块，每个模块挂在自己的 apiPath 下。 */
function promptRoutes(app: Express, auth: AuthManager, managers: Record<PromptModuleId, PromptPresetManager>) {
  app.use('/api/ai/prompt-modules', promptModuleListRouter((req) => auth.actor(req)));
  for (const module of promptPresets.list()) {
    const manager = managers[module.id];
    app.use(
      module.apiPath,
      (req, _res, next) => {
        const actor = auth.actor(req);
        // 提示词全员共用，进所有人助手的系统提示词：只有设置页用，只给超级管理员账号看；改动和 AI 设置一样要先进超级管理员模式
        if (req.method === 'GET') requireSuperAdminAccount(actor, '查看提示词');
        else requireSuperModeFor(actor, '修改提示词');
        next();
      },
      promptSettingsRouter(module.id, manager, auth.csrf),
    );
  }
}

/** 有构建好的页面（dist）就一起发：入口页不缓存，带内容摘要的资源长期缓存，别的地址都回入口页 */
function staticSite(app: Express) {
  const dist = resolve('dist');
  if (!existsSync(dist)) return;
  app.use(express.static(dist, {
    setHeaders(res, file) {
      const relative = file.slice(dist.length + 1).replaceAll('\\', '/');
      if (relative === 'index.html') res.setHeader('Cache-Control', 'no-cache');
      else if (/^assets\/(?:[^/]+\/)*[^/]+-[A-Za-z0-9_-]{8}\.[^/]+$/.test(relative))
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    },
  }));
  app.get('/{*path}', (_req, res) =>
    res.sendFile('index.html', { root: dist, headers: { 'Cache-Control': 'no-cache' } }),
  );
}

export function createApp(store: Store, options: AppOptions) {
  const app = express();
  installRequestGuards(app, options);
  healthRoute(app, options.deployment);
  // 业务总览：今日、概况、关联记录
  app.use('/api', workbenchRouter(store, options.auth, options.problems));
  // 新增核对身份仅服务于导入准备，不改变既有业务或AI设置的访问策略。
  if (options.auth) app.use('/api/auth', options.auth.router());
  // 使用手册（docs/使用手册.md），“使用说明”页显示它，助手的 guide.read 读同一份
  app.use('/api/guide', userManualRouter(options.auth));
  if (options.auth) app.use('/api/deletions', deletionRouter(store, options.auth));
  if (options.auth)
    app.use(
      '/api/management',
      dataManagementRouter(store, options.auth, options.imports),
    );
  if (options.assistant && options.auth) {
    app.use('/api/assistant', assistantRouter(options.assistant, options.auth));
  }
  app.use('/api', salesRouters.marksRouter(store, options.auth));
  // 收件箱不引识别导入、订单和账号模块：导入记录的读法、转入 AI 导入的上传、订单的新建（防重复请求号、校验、审计）、
  // 账号的读法（处理人的编号换成名字）从这里传进去
  app.use(
    '/api/inbox',
    inboxRouter(store, {
      records: ImportManager.importRecords(store),
      accounts: options.auth ?? NO_ACCOUNTS,
      auth: options.auth,
      imports: options.imports,
      bots: options.bots,
      orders: { create: (order, actor) => createOrder(store, order, actor) },
    }),
  );
  // 供应商、采购单、库存品和流水、订货单（含登记到货）归采购库存；单据事实与登记到货由单据流转经 operationsRegistry 登记
  app.use('/api', operationsForApp.router(store, options.auth));
  // 送货单原件和 AI 识别属于识别导入（到货识别用识别导入装配时给的那一个），先挂，免得被单据的 /:id 路由接走
  if (options.imports) app.use('/api/flow', receiptSourceRouter(options.auth, options.imports.options.receiptAi));
  app.use('/api/flow', flowServerForApp.router(store, options.auth));
  app.use('/api/finance', financeRouter(store, options.auth, options.problems));
  app.use('/api/documents', documentsRouter(store, options.auth));
  if (options.auth && options.promptModules) promptRoutes(app, options.auth, options.promptModules);
  /** 识别要花钱、工作区里是客户文件，写操作都要业务编辑权限；读取放开。 */
  const writeGuard = (req: Request, _res: Response, next: NextFunction) => {
    if (options.auth && req.method !== 'GET')
      requirePermission(options.auth.actor(req), 'business:edit');
    next();
  };
  // 客户产品订单：客户、产品、订单的列表、单条、新建、修改；删除归档：六类档案的批量归档、恢复
  app.use('/api', salesRouters.recordsRouter(store, options.auth));
  app.use('/api', lifecycleRouter(store, options.auth));
  const auth = options.auth;
  // AI 设置：改设置要超级管理员账号，权限关卡在 AI 接入的路由里
  app.use(
    '/api/ai/settings',
    aiSettingsRouter(options.aiSettings || new AiSettingsManager(), auth ? (req) => auth.actor(req) : undefined),
  );
  if (options.imports)
    app.use(
      '/api/ai/imports',
      writeGuard,
      importRouter(options.imports, (req) => options.auth?.actor(req) || null, { store, execution: options.execution }),
    );
  // 页面上报的报错存进出错记录库，助手和管理员排查时一起查（modules/core/server/diagnostics/）
  app.use('/api/diagnostics', pageProblemRouter(options.problems, (req) => options.auth?.actor(req) ?? null));
  app.use('/api', (_req, res) => res.status(404).json({ message: '接口不存在' }));
  staticSite(app);
  app.use(apiErrorHandler);
  return app;
}
