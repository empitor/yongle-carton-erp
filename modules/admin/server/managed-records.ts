import { type Store } from '../../core/server/index.js';
import { clampPage } from '../../core/server/index.js';
import { DEFAULT_PAGE_SIZE } from '../../core/shared/index.js';
import {
  managedAdapters, type InputOf, type ListedOf, type ManagedInput, type ManagedModule, type ManagedRecord, type RecordOf,
} from './record-adapters.js';
import { currentPartyNames, recordIndex, searchIndex } from './record-index.js';
// 数据管理读记录：一个模块的全部记录或选中的几条，每条给列表显示用的 record 和编辑窗用的 input（补上名字、单号、用没用过）。
// 怎么读、整理成编辑窗内容、列表另补哪几项由各业务模块的记录适配给（record-adapters.ts 的表）。

/** 一条记录和它的编辑窗内容（按适配跑的） */
type Entry = { record: ManagedRecord; input: ManagedInput };
/** 选中的一条：按编号读的 record，和编辑窗用的 input（模块写死的调用拿到这个模块的类型） */
export type Selected<M extends ManagedModule = ManagedModule> = { record: RecordOf<M>; input: InputOf<M> };
/** 列表的一条：显示用的 record（补了适配的 shown 给的几项），和编辑窗用的 input */
export type Listed<M extends ManagedModule = ManagedModule> = { record: ListedOf<M>; input: InputOf<M> };
/** 列表读哪一页：关键字（名称、单号、客户名、供应商名或内部编号）、页码（不给是全部）、一页几条 */
export type ListQuery = { q?: string; page?: number; pageSize?: number };
/** 列表的一页：这一页的记录、筛出来的条数、这个模块一共几条；按页读的另带实际页码和一页几条（同全站列表） */
export type ListPage<T> = { records: T[]; filteredRecords: number; totalRecords: number; page?: number; pageSize?: number };

export class ManagedRecords {
  constructor(readonly store: Store) {}
  /**
   * 一个模块的全部记录（含归档的）；给了编号只读这几条，照给的先后排。
   * 编辑窗内容按读出来的那条整理，列表另补的几项（产品下过单没有、库存品用没用过）只补在显示用的 record 上，input 和库里都不改
   */
  list<M extends ManagedModule>(module: M, ids?: readonly number[]): Listed<M>[];
  list(module: ManagedModule, ids?: readonly number[]): Entry[] {
    if (ids && !ids.length) return [];
    const adapter = managedAdapters[module];
    const records = adapter.read(this.store, true, ids);
    const shown = adapter.shown && records.length ? adapter.shown(this.store, records) : records;
    const found = records.map((record, i) => ({ record: shown[i], input: adapter.input(record) }));
    if (!ids) return found;
    const byId = new Map(found.map((x) => [x.record.id, x]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
  /**
   * 数据管理列表的一页：按关键字搜（record-index.ts 的 searchIndex）、按编号从新到旧，
   * 先在目录里挑出这一页的编号，只组装这一页。
   * 不带 page 回全部筛出来的（助手读一个模块的全部记录）；什么都不筛时直接整类读，不先读目录。
   */
  page<M extends ManagedModule>(module: M, query: ListQuery): ListPage<Listed<M>>;
  page(module: ManagedModule, { q, page, pageSize = DEFAULT_PAGE_SIZE }: ListQuery): ListPage<Entry> {
    if (!q && !page) {
      const records = this.list(module);
      return { records, filteredRecords: records.length, totalRecords: records.length };
    }
    const all = recordIndex(this.store, module),
      found = searchIndex(this.store, module, all, q ?? '');
    const at = page && clampPage(page, pageSize, found.length);
    const chosen = at ? found.slice((at - 1) * pageSize, at * pageSize) : found;
    return {
      records: this.list(module, chosen.map((r) => r.id)),
      filteredRecords: found.length,
      totalRecords: all.length,
      ...(at ? { page: at, pageSize } : {}),
    };
  }
  /**
   * 编辑窗的关联候选：给了编号只读这几条（编辑窗里当前选着的）；没给按关键字搜（同列表），
   * 从新到旧最多一页（DEFAULT_PAGE_SIZE，和可搜索下拉一次列出的一样多）。只给列表显示用的 record；
   * 订单、采购单另带往来单位现在的名称（currentPartyName，见 record-index.ts 的 currentPartyNames）。
   */
  candidates(module: ManagedModule, { q, ids }: { q?: string; ids?: readonly number[] }) {
    const chosen =
      ids ?? searchIndex(this.store, module, recordIndex(this.store, module), q ?? '').slice(0, DEFAULT_PAGE_SIZE).map((r) => r.id);
    const records = this.list(module, chosen).map((x) => x.record);
    const now = currentPartyNames(this.store, module, records);
    return records.map((r) => (now.has(r.id) ? { ...r, currentPartyName: now.get(r.id) } : r));
  }
  /**
   * 选中的那几条：按编号读、各自组装（含归档的），和 list 给的同一份 input。
   * 改一条记录不再把这个模块的全部记录组装一遍。
   */
  selected<M extends ManagedModule>(module: M, ids: readonly number[]): Map<number, Selected<M>>;
  selected(module: ManagedModule, ids: readonly number[]): Map<number, Entry> {
    const adapter = managedAdapters[module];
    const found = adapter.pick ? adapter.pick(this.store, ids) : adapter.read(this.store, true, ids);
    return new Map(found.map((record) => [record.id, { record, input: adapter.input(record) }]));
  }
}
