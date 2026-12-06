// 只管：页面上“正在看的那条记录”的叫法在页面和模型之间换算。页面（data-agent-module、聊天请求的 context.module、页面快照）
// 只报全站记录种类（stock_items、task……），模型查记录用记录模块（raw_inventory、production_tasks……），
// 交给模型的快照换成记录模块，模型让页面看哪条记录时换回全站种类。对照只在数据管理（插座 adminForAssistant 的 recordModules）。
// 只换叫法，不改别的内容。
import { AppError } from '../../../core/server/index.js';
import { adminForAssistant } from '../../../admin/server/index.js';
import { pageObserveSchema, type PageSnapshot } from '../../shared/index.js';
import type { Module, ToolContext } from './context.js';

/** 页面报的记录种类换成记录模块（moduleOfPage）：库存品按这一条是原材料还是成品分；不认识的种类、已经不在的库存品没有 */
const { isModule, moduleOfPage, recordKindOf } = adminForAssistant.recordModules;

const notFound = (): never => {
  throw new AppError('记录不存在或已归档。', 404);
};
/** 预读页面上正在看的那条记录用：换不成（库存品不在了）按“记录不存在”报（和 records.get 读不到同一句） */
export function moduleOfPageRecord(ctx: ToolContext, record: string, id: number): Module {
  return moduleOfPage(ctx.store, record, id) ?? notFound();
}

/**
 * 交给模型的页面快照：当前记录的种类换成记录模块，模型照着就能查。换不成的（库存品刚被删了）照页面报的留着，
 * 模型去查会得到“记录不存在”。
 */
export function snapshotForModel(ctx: ToolContext, snapshot: PageSnapshot): PageSnapshot {
  const record = snapshot.record;
  if (!record) return snapshot;
  return { ...snapshot, record: { ...record, module: moduleOfPage(ctx.store, record.module, record.id) ?? record.module } };
}

/** 模型让页面看某条记录（page.observe 的 record）：记录模块换回页面上的全站记录种类，别的写法原样交给页面比对 */
export function observeForPage(raw: unknown) {
  const args = pageObserveSchema.parse(raw),
    record = args.record;
  if (!record || !isModule(record.module)) return args;
  return { ...args, record: { ...record, module: recordKindOf(record.module) } };
}
