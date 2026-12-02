import { Router, type Request } from 'express';
import { requireSuperAdminAccount, route, type Actor } from '../../core/server/index.js';
import { promptActions, type PromptApi, type PromptModuleId } from '../shared/index.js';
import type { PromptPresetManager } from './prompt-presets.js';
import { aiPageGuard } from './page-guard.js';
import { promptModulesMount, promptPresets } from './recognition-modules.js';

/**
 * 列出提示词模块（接口表 modules/ai/shared/prompt-api.ts）：app.ts 把它挂在 /api/ai/prompt-modules 下。
 * 和各模块的地址一样只给超级管理员账号；不经页面关卡（和各模块的地址不同，没有跨站拒绝和 no-store），只读模块身份和展示信息。
 */
export function promptModuleListRouter(actorOf: (req: Request) => Actor | null) {
  const router = Router();
  route<PromptApi>(router, promptModulesMount)(`GET ${promptModulesMount}`, ({ req }) => {
    requireSuperAdminAccount(actorOf(req), '查看提示词');
    return promptPresets.list().map((module) => ({
      id: module.id,
      name: module.name,
      description: module.description,
      purpose: module.purpose,
      apiPath: module.apiPath,
      status: module.status,
      documents: module.documents,
      usage: module.usage,
    }));
  });
  return router;
}

/**
 * 一个提示词模块的地址（接口表 modules/ai/shared/prompt-api.ts）：app.ts 把它挂在 /api/ai/prompt-modules/模块 下，
 * 登录和超级管理员模式在挂的地方查，这里查跨站和页面凭证。读当前预设；五种改法改完回改后的整份。
 */
export function promptSettingsRouter(module: PromptModuleId, manager: PromptPresetManager, csrfToken: string) {
  const router = Router();
  const { id } = promptPresets.definition(module);
  const base = `${promptModulesMount}/${id}` as const;
  const on = route<PromptApi>(router, base);
  router.use(aiPageGuard(csrfToken, '提示词设置'));
  const view = () => ({ ...manager.view(), csrfToken });
  on(`GET ${base}`, view);
  for (const action of promptActions)
    on(`POST ${base}/${action}`, ({ body }) => {
      manager.change(action, body);
      return view();
    });
  return router;
}
