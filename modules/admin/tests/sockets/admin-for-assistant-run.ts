// 经插座 adminForAssistant 的工具读、出方案、执行，和助手调的是同一条路（参数照工具的结构校验）。
// 工具回外壳互相调用（批量归档出每条的方案、归档时试执行一遍）也回到这里；识别导入总入口是内存里的一套，
// “查删改影响”由测试给（不给的一调就报错）。内存库、虚构账号用。
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { requireSignedIn, type Actor, type Store, type toolKit } from '../../../core/server/index.js';
import { AiSettingsManager } from '../../../ai/tests/ai-support-fixture.js';
import { testImports } from '../../../../tests/support/order-import-fixture.js';
import { adminForAssistant } from '../../server/index.js';

type Tool = (typeof adminForAssistant.tools)[number];
/** 工具拿到的上下文（业务库、识别导入总入口和查删改影响、外壳），按插座的工具类型取 */
type Context = Parameters<NonNullable<Tool['commit']>>[0];
type Who = Actor | null | undefined;

/** 按名字找交给助手的数据管理工具，找不到报错 */
export function adminTool(name: string): Tool {
  const tool = adminForAssistant.tools.find((t) => t.name === name);
  if (!tool) throw new Error('没有这个数据管理工具：' + name);
  return tool;
}

function readWith(ctx: Context, name: string, raw: unknown, who: Who) {
  const read = adminTool(name).check(raw).read;
  if (!read) throw new Error(name + ' 不是只读工具');
  return read(ctx, who);
}
function prepareWith(ctx: Context, name: string, raw: unknown, who: Who, binding: string) {
  const build = adminTool(name).check(raw).build;
  if (!build) throw new Error(name + ' 不是写工具');
  return build(ctx, requireSignedIn(who), binding);
}
function commitWith(ctx: Context, plan: toolKit.ToolPlan, who: Who, binding: string) {
  const { commit } = adminTool(plan.tool);
  if (!commit) throw new Error(plan.tool + ' 不能按方案执行');
  return commit(ctx, plan, requireSignedIn(who), binding);
}

/**
 * 一套工具上下文：用完调 close（关掉识别导入和 AI 设置，业务库由测试自己关）。
 * recordContext 是 management.context 要的“查删改影响”，不给的一调就报错。
 */
export function adminTools(store: Store, recordContext?: Context['services']['recordContext']) {
  const settings = new AiSettingsManager({ protector: { protect: (s) => s, unprotect: (s) => s } });
  const imports = testImports({ store, directory: join(tmpdir(), 'erp-admin-socket-' + randomUUID()), settings, database: ':memory:' });
  const refuse = (what: string) => () => {
    throw new Error('这个测试没给' + what);
  };
  const shell: toolKit.ToolShell = {
    read: (name, raw, who) => readWith(ctx, name, raw, who),
    prepare: (name, raw, who, binding) => prepareWith(ctx, name, raw, who, binding),
    commit: (plan, who, binding) => commitWith(ctx, plan, who, binding),
    recordCard: () => {
      throw new Error('数据管理的工具不该要卡片写法');
    },
  };
  const ctx: Context = { store, services: { imports, recordContext: recordContext ?? refuse('查删改影响') }, tools: shell };
  /** 流程类直接执行的那次要的这一轮会话：只有身份核对，别的一调就报错 */
  const conversationOf = (who: Actor): toolKit.ToolConversation => ({
    threadId: 'socket-test',
    requestId: 'socket-test',
    page: '',
    files: [],
    open: refuse('附件'),
    slot: refuse('会话状态'),
    check: () => who,
    signal: new AbortController().signal,
    emit: () => {},
  });
  return {
    ctx,
    imports,
    read: (who: Who, name: string, raw: unknown) => readWith(ctx, name, raw, who),
    /** 按名单直接执行的那次（management.workspaces 列出） */
    run: (who: Actor, name: string, raw: unknown) => {
      const run = adminTool(name).check(raw).run;
      if (!run) throw new Error(name + ' 这样调不能直接执行');
      return run({ ...ctx, conversation: conversationOf(who) });
    },
    /** 按工具名出方案，返回方案、方案的数据版本和执行 */
    plan: (who: Actor, name: string, raw: unknown) => {
      const plan = prepareWith(ctx, name, raw, who, 'socket-test');
      return { plan, stamp: () => adminTool(name).stamp?.(ctx, plan, who), commit: () => commitWith(ctx, plan, who, 'socket-test') };
    },
    close: () => {
      imports.close();
      settings.close();
    },
  };
}
