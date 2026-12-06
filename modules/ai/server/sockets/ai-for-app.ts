/**
 * 插座 aiForApp：AI 接入交给装配的。打开 AI 设置（密钥库）和三个提示词模块的管理器，挂 AI 设置、提示词设置的地址；
 * 打开的这几样装配原样交给识别导入、到货识别和助手。实现（server/index.ts）标注这个类型；验收测试在 modules/ai/tests/sockets/。
 *
 * Own 是 AI 接入自己的两样：AI 设置（settings，close() 关库、credentialWarning() 是部署时密钥保护的提醒）和
 * 一个提示词模块的管理器（prompts，close() 关库）。插座文件不引本模块的实现，类型写成类型参数，由实现标注时填上；
 * 装配按 AiSettings（ai-settings.ts）、PromptPresets（ai-prompt-presets.ts）交给识别导入和助手，这里限定两样对得上。
 */
import type { IncomingMessage } from 'node:http';
import type { Actor, route } from '../../../core/server/index.js';
import type { PromptModuleId } from '../../shared/index.js';
import type { PromptPresets } from './ai-prompt-presets.js';
import type { AiSettings } from './ai-settings.js';

/** 挂地址的路由（基础的 route 往里写的那种） */
type Router = Parameters<typeof route>[0];

export type AiForApp<Own extends { settings: AiSettings; prompts: PromptPresets }> = {
  settings: {
    /** AI 设置库的默认位置：配置目录下 ai/settings.sqlite */
    defaultPath: () => string;
    /** 打开 AI 设置；不给 file 是只在内存里的（不带登录的测试实例） */
    open: (file?: string) => Own['settings'];
    /** AI 设置的地址，挂在 /api/ai/settings 下：改设置要超级管理员账号，关卡在这里面 */
    router: (settings: Own['settings'], actorOf?: (req: IncomingMessage) => Actor | null | undefined) => Router;
  };
  prompts: {
    /** 提示词库的默认目录：业务库目录下 ai-prompts，每个模块一个文件 */
    defaultDirectory: () => string;
    /** 打开三个提示词模块各自的管理器（订单识别、送货单识别、助手）；有一个打不开就关掉已开的再抛 */
    openAll: (directory: string) => Record<PromptModuleId, Own['prompts']>;
    /** 登记过的提示词模块：编号和设置地址（/api/ai/prompt-modules/<编号>） */
    modules: () => readonly { id: PromptModuleId; apiPath: string }[];
    /** 列提示词模块的地址，挂在 /api/ai/prompt-modules 下 */
    listRouter: (actorOf: (req: IncomingMessage) => Actor | null) => Router;
    /** 一个提示词模块的设置地址，挂在它的 apiPath 下；写入要带 csrfToken 这个页面凭证 */
    router: (module: PromptModuleId, manager: Own['prompts'], csrfToken: string) => Router;
  };
};
