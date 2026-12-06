// 经插座 flowForAssistant 的工具读、出方案、执行，和助手调的是同一条路（参数照工具的结构校验）。
// 单据流转的工具不回外壳互相调用，外壳给的是一调就报错的。内存库、虚构账号用。
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import { flowForAssistant } from '../../server/index.js';

const unused = () => {
  throw new Error('单据流转的工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };
/** 单据流转的工具、卡片拿到的上下文：业务库，没有服务，外壳一调就报错 */
export const contextOf = (store: Store) => ({ store, services: {}, tools: shell });

/** 按名字找交给助手的单据流转工具，找不到报错 */
export function flowTool(name: string) {
  const tool = flowForAssistant.tools.find((t) => t.name === name);
  if (!tool) throw new Error('没有这个单据流转工具：' + name);
  return tool;
}

/** 按工具名读 */
export function readFlow(store: Store, who: Actor, name: string, args: unknown) {
  const read = flowTool(name).check(args).read;
  if (!read) throw new Error(name + ' 不是只读工具');
  return read(contextOf(store), who);
}

/** 按工具名出方案，返回方案、方案的数据版本和执行 */
export function planFlow(store: Store, who: Actor, name: string, args: unknown) {
  const tool = flowTool(name),
    build = tool.check(args).build,
    { commit, stamp } = tool;
  if (!build || !commit) throw new Error(name + ' 不是写工具');
  const ctx = contextOf(store),
    plan = build(ctx, who, 'socket-test');
  return { plan, stamp: () => stamp?.(ctx, plan, who), commit: () => commit(ctx, plan, who, 'socket-test') };
}
