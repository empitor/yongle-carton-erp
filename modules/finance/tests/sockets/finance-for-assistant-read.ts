// 经插座 financeForAssistant 的工具读财务，和助手调的是同一条路（参数照工具的结构校验，结果是给模型看的样子）。
// 读财务的工具不回外壳互相调用，外壳给的是一调就报错的。内存库、虚构账号用。
import type { Actor, ProblemLog, Store, toolKit } from '../../../core/server/index.js';
import { financeForAssistant } from '../../server/index.js';

const unused = () => {
  throw new Error('读财务的工具不该回外壳调用');
};
const shell: toolKit.ToolShell = { read: unused, prepare: unused, commit: unused, recordCard: unused };
const quiet: Pick<ProblemLog, 'record'> = { record: () => undefined };

/** 按名字找交给助手的财务工具，找不到报错 */
export function financeTool(name: string) {
  const tool = financeForAssistant.tools.find((t) => t.name === name);
  if (!tool) throw new Error('没有这个财务工具：' + name);
  return tool;
}

/** 按工具名读财务；补扫时读不出来的单据记进 problems（默认不记） */
export function readFinance(store: Store, who: Actor | null, name: string, args: unknown = {}, problems = quiet) {
  const read = financeTool(name).check(args).read;
  if (!read) throw new Error(name + ' 不是只读工具');
  return read({ store, services: { problems }, tools: shell }, who);
}
