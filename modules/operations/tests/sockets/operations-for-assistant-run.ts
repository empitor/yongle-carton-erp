// 经插座 operationsForAssistant 的工具读、出方案、执行，和助手调的是同一条路（参数照工具的结构校验）。
// 采购库存的工具不回外壳互相调用，外壳给的是一调就报错的。内存库、虚构账号用。
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import { operationsForAssistant } from '../../server/index.js';

const unused = () => {
  throw new Error('采购库存的工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };
/** 采购库存的工具、卡片拿到的上下文：业务库，没有服务，外壳一调就报错 */
export const contextOf = (store: Store) => ({ store, services: {}, tools: shell });

/** 插座上的一种卡片（cards），找不到报错 */
export function cardOf(kind: string) {
  const card = operationsForAssistant.cards.find((c) => c.kind === kind);
  if (!card) throw new Error('没有这种卡片：' + kind);
  return card;
}

/** 按名字找采购库存交给助手的工具，找不到报错 */
export function batchTool(name: string) {
  const tool = operationsForAssistant.tools.find((t) => t.name === name);
  if (!tool) throw new Error('没有这个采购库存工具：' + name);
  return tool;
}

/** 按工具名读 */
export function readBatch(store: Store, who: Actor, name: string, args: unknown) {
  const read = batchTool(name).check(args).read;
  if (!read) throw new Error(name + ' 不是只读工具');
  return read(contextOf(store), who);
}

/** 按工具名出方案，返回方案和执行 */
export function planBatch(store: Store, who: Actor, name: string, args: unknown) {
  const tool = batchTool(name),
    build = tool.check(args).build,
    { commit } = tool;
  if (!build || !commit) throw new Error(name + ' 不是写工具');
  const ctx = contextOf(store),
    plan = build(ctx, who, 'socket-test');
  return { plan, commit: () => commit(ctx, plan, who, 'socket-test') };
}
