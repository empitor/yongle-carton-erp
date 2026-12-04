import { dateSchema, today } from '../../core/shared/index.js';
import { deliverableOrder } from './domain.js';
import { SEARCH_MAX_LENGTH } from './limits.js';
import { hasCompleteProductIdentity, type SpecFields } from './product-details.js';

export type MaybeText = string | null | undefined;
export type ListResult<T, M = Record<string, never> | null> = {
  rows: T[];
  totalRecords: number;
  metrics: M;
  /** 筛选后的总条数；分页时 rows 只是其中一页。 */
  filteredRecords: number;
  page?: number;
  pageSize?: number;
};
export const pastDate = (value: unknown, date: string) =>
  typeof value === 'string' && dateSchema.safeParse(value).success && value < date;
export function orderMetrics(rows: { status: string; deliveryDate?: unknown }[], date = today()) {
  return {
    total: rows.length,
    pending: rows.filter(deliverableOrder).length,
    overdue: rows.filter((r) => deliverableOrder(r) && pastDate(r.deliveryDate, date)).length,
  };
}

export const productIncomplete = (row: SpecFields) => !hasCompleteProductIdentity(row);
export function productMetrics(rows: (SpecFields & { archived?: unknown })[]) {
  return {
    total: rows.length,
    enabled: rows.filter((r) => !r.archived).length,
    incomplete: rows.filter(productIncomplete).length,
  };
}
export function matchesProduct(
  row: { name?: MaybeText; customerName?: MaybeText; material?: MaybeText; flute?: MaybeText; requirements?: MaybeText },
  q: string,
) {
  return [row.name, row.customerName, row.material, row.flute, row.requirements]
    .join(' ')
    .toLowerCase()
    .includes(q.toLowerCase());
}
/** 客户、供应商共用的搜索文字：名称、联系方式和备注 */
type PartySearchText = {
  name?: MaybeText;
  contact?: MaybeText;
  phone?: MaybeText;
  address?: MaybeText;
  notes?: MaybeText;
};
/** 客户、供应商、库存品的关键词搜索要看的文字 */
type OperationalText = PartySearchText & {
  number?: MaybeText;
  customerName?: MaybeText;
  supplierName?: MaybeText;
  specification?: MaybeText;
  material?: MaybeText;
  flute?: MaybeText;
};
/**
 * 一条记录能被搜到的文字（小写）：列表按整句找，命令面板按几个词都要有。
 * 没填、这类记录没有的栏目不拼进去，字段之间只隔一个空格，“公司名 联系人”这种跨栏的整句才搜得到。
 */
function operationalSearchText(row: OperationalText) {
  return [
    row.name,
    row.number,
    row.customerName,
    row.supplierName,
    row.specification,
    row.material,
    row.flute,
    row.contact,
    row.phone,
    row.address,
    row.notes,
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}
export const matchesOperationalRecord = (row: OperationalText, q = '') =>
  operationalSearchText(row).includes(q.toLowerCase());

export const salesSearch = { operationalSearchText, SEARCH_MAX_LENGTH };
