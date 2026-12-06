import { recordModules, type RecordKind, type RecordModule, type StockKind } from '../../shared/record-modules.js';
import { recordAdapters } from '../record-adapters.js';

/*
 * 记录模块（助手查记录、改记录的 records.* 的 module，raw_inventory 这一套）和全站记录种类的对照。
 * 全站记录种类是修改历史、删除、数据管理、页面“正在看哪条记录”用的那一套（档案表名、stock_items、单据种类），
 * 页面只报全站记录种类，记录模块由服务器按这张对照翻译（库存品按它是原材料还是成品分两个模块）。
 * 中文名、记录种类、库存品种类、专门页面写在各业务模块的记录适配里（../record-adapters.ts 的表），这里按它查。
 * 数据管理服务端直接用；助手经插座 adminForAssistant 的 recordModules 取（打开页面的别名 modulePages 是其中的 pages）。
 * 模块名单和类型在 ../../shared/record-modules.ts（插座的类型要从名单取）。
 */

export const isRecordModule = (v: unknown): v is RecordModule => recordModules.some((m) => m === v);
/** 模块的中文名 */
export const moduleName = (module: RecordModule) => recordAdapters[module].name;
/** 模块对应的全站记录种类 */
export const recordKindOf = (module: RecordModule): RecordKind => recordAdapters[module].record;
/** 库存品模块是原材料还是成品；别的模块没有 */
export const stockKindOf = (module: RecordModule): StockKind | undefined => recordAdapters[module].stockKind;
/** 全站记录种类（库存品再加种类）对应的记录模块；对不上是 undefined */
export const moduleOfRecord = (record: RecordKind, stockKind?: StockKind) =>
  recordModules.find((m) => recordAdapters[m].record === record && recordAdapters[m].stockKind === stockKind);
/** 有专门页面的模块：模块名 → 页面地址（助手的 ui.open 按模块名打开） */
export const modulePages: Record<string, string> = Object.fromEntries(
  recordModules.flatMap((m) => {
    const page = recordAdapters[m].page;
    return page ? [[m, page]] : [];
  }),
);
