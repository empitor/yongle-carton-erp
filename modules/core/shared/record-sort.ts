/** 列表排序规则：前端本地排序和服务端分页共用，保证翻页前后顺序一致。 */
export const recordSorts = ['recent', 'oldest', 'name', 'due'] as const;
export type RecordSort = (typeof recordSorts)[number];

/** 能按 recordSorts 排的一行 */
export type Sortable = {
  id: number;
  name?: string;
  number?: string;
};

export function compareRecords<T extends Sortable>(sort: RecordSort, dueDate?: (row: T) => string | null | undefined) {
  return (a: T, b: T) => {
    if (sort === 'name')
      return (
        String(a.name || a.number).localeCompare(String(b.name || b.number), 'zh-CN', {
          numeric: true,
        }) || b.id - a.id
      );
    if (sort === 'due')
      return (
        (dueDate?.(a) ?? '').localeCompare(dueDate?.(b) ?? '') || b.id - a.id
      );
    return sort === 'oldest' ? a.id - b.id : b.id - a.id;
  };
}
