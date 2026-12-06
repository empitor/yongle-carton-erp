import type { recordKinds } from '../../flow/shared/index.js';
import type { stockKind } from '../../operations/shared/index.js';

/*
 * 记录模块（助手查记录、改记录的 records.* 的 module）的名单和类型：插座 adminForAssistant 的类型要从名单取，所以留在共用层、
 * 不进出口（只被本模块插座文件 import type 和数据管理服务端引用）。和全站记录种类的对照、中文名、页面在
 * modules/admin/server/assistant/record-modules.ts。
 */

/** 记录模块；顺序就是给模型看的顺序 */
export const recordModules = [
  'customers',
  'products',
  'orders',
  'suppliers',
  'purchases',
  'raw_inventory',
  'finished_inventory',
  'arrivals',
  'production_tasks',
  'production_records',
  'deliveries',
  'movements',
] as const;
export type RecordModule = (typeof recordModules)[number];
/** 全站记录种类（流水不是能单独管的记录，记录模块单列一个 movements） */
export type RecordKind = (typeof recordKinds)[number] | 'movements';
/** 库存品是原材料还是成品 */
export type StockKind = (typeof stockKind.values)[number];
