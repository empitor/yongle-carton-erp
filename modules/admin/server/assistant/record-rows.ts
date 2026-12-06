// 只管：按记录模块读记录（助手的 records.* 用）——取列表 recordRows、按编号取一条 recordRow、记录在页面上的链接 recordLink，
// 页面报的记录种类换成记录模块 moduleOfPage。
// 每个模块怎么读、链接怎么拼由各业务模块的记录适配给（../record-adapters.ts 的表）：档案、订单、采购单按记录种类读（和数据管理页
// 同一份）再补归档标记，库存品、流水、单据由各自的适配读（单据补好关联的名称和客户）。
import { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import { requireSignedIn } from '../../../core/server/index.js';
import { recordModules, type RecordModule } from '../../shared/record-modules.js';
import type { Fields } from '../sockets/record-adapters.js';
import { isManagedModule, managedAdapters, recordAdapters } from '../record-adapters.js';
import { moduleOfRecord } from './record-modules.js';

export type Module = RecordModule;
export const moduleSchema = z.enum(recordModules);

/** 一条记录：各模块字段不同，按字段名读 */
export type ModuleRecord = Fields;
/** 记录的版本号（流水没有版本） */
export const recordVersion = (r: ModuleRecord) => ('version' in r ? r.version : undefined);

export function recordRows(store: Store, module: Module, actor: Actor, archived = false): readonly ModuleRecord[] {
  requireSignedIn(actor);
  return recordAdapters[module].rows(store, archived);
}
/** 单据的编号是正整数；流水是 UUID */
function numericId(id: number | string) {
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 && String(n) === String(id) ? n : null;
}
/**
 * 按主键取一条，结构和 rows() 里那条完全一样。档案、库存品、单据都按编号直接查，流水按它的库存品和日期圈出来，
 * 都不全量加载后再 find。
 */
export function recordRow(store: Store, module: Module, actor: Actor, archived: boolean, id: number | string): ModuleRecord | undefined {
  return recordRowsByIds(store, module, actor, archived, [id])[0];
}
/**
 * 按主键取几条，和给的编号一一对应（没有的是 undefined），每条和 rows() 里那条完全一样。档案、库存品、单据按编号一次批量读；
 * 编号不是正整数的（流水是 UUID）按适配的 row 逐条读。
 */
export function recordRowsByIds(store: Store, module: Module, actor: Actor, archived: boolean, wanted: readonly (number | string)[]): (ModuleRecord | undefined)[] {
  requireSignedIn(actor);
  const adapter = recordAdapters[module];
  const one = adapter.row;
  if (one) return wanted.map((id) => one(store, String(id)));
  const numbers = [...new Set(wanted.map(numericId).filter((n) => n !== null))];
  const found = new Map<number, ModuleRecord>();
  for (const row of numbers.length ? adapter.rows(store, archived, numbers) : []) if (!found.has(Number(row.id))) found.set(Number(row.id), row);
  return wanted.map((id) => {
    const n = numericId(id);
    return n === null ? undefined : found.get(n);
  });
}
/**
 * 页面报的全站记录种类和编号换成记录模块（页面上正在看的那条记录）：库存品按这一条是原材料还是成品分；
 * 不认识的种类、已经不在的库存品没有
 */
export function moduleOfPage(store: Store, record: string, id: number): Module | undefined {
  if (!isManagedModule(record)) return undefined;
  const modules = recordModules.filter((m) => recordAdapters[m].record === record);
  if (!modules.some((m) => recordAdapters[m].stockKind)) return moduleOfRecord(record);
  const row = managedAdapters[record].read(store, true, [id])[0];
  return row && modules.find((m) => recordAdapters[m].stockKind === row.kind);
}
/**
 * 记录在页面上的链接：和页面别处一样直接打开那一条，已归档的也一样
 * （单条读取和已归档列表同一条线，modules/core/server/http/permissions.ts 的 includeArchivedForRecord）
 */
export function recordLink(module: Module, row: Fields) {
  return recordAdapters[module].link(row);
}
