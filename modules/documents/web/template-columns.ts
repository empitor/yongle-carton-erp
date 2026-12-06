// 单据模板设置页“明细列恢复默认”：只在页面上用，默认列和顺序见 modules/documents/shared/document-templates.ts
import { defaultTemplateColumns, type DocumentColumn, type DocumentKind } from '../shared/index';

/** 明细列是否就是默认（没自定义过，或者和默认列、顺序完全一样）。 */
export const templateColumnsAreDefault = (t: { kind: DocumentKind; columns?: DocumentColumn[] }) => {
  const d = defaultTemplateColumns(t.kind);
  return !t.columns || (t.columns.length === d.length && t.columns.every((c, i) => c === d[i]));
};

/**
 * 明细列恢复默认：去掉自定义列，回到这类单据的默认列和顺序。只动明细列，其他设置原样保留。
 * 去掉而不是复制一份默认数组，保存后和从没改过的模板一样，以后默认列调整也会跟着走。
 */
export const resetTemplateColumns = <T extends { columns?: DocumentColumn[] }>(
  t: T,
): Omit<T, 'columns'> => {
  const { columns: _removed, ...rest } = t;
  return rest;
};
