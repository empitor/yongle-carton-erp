import { z } from 'zod';
import { dateSchema } from '../../core/shared/index.js';
import { purchaseStatuses, purchaseBusinessStatuses, arrivalProgresses } from './operations.js';
import { pendingPurchase } from './business-metrics.js';
import { salesSearch, type MaybeText } from '../../sales/shared/index.js';
export const purchaseFilterSchema = z
  .object({
    q: z.string().max(salesSearch.SEARCH_MAX_LENGTH).optional(),
    // 只按单号找（下拉里找已到齐的采购单）：不搜明细文字，服务端不用读明细内容
    number: z.string().max(salesSearch.SEARCH_MAX_LENGTH).optional(),
    // 地址上给的是文字：输入写成数字或文字（接口表的查询参数照它写）
    supplierId: z.coerce.number<number | string>().int().positive().optional(),
    supplierName: z.string().max(salesSearch.SEARCH_MAX_LENGTH).optional(),
    status: z.enum(purchaseStatuses).optional(),
    businessStatus: z.enum(purchaseBusinessStatuses).optional(),
    arrivalProgress: z.enum(arrivalProgresses).optional(),
    start: dateSchema.optional(),
    end: dateSchema.optional(),
    pending: z.enum(['1', '0']).optional(),
  })
  .refine((v) => !v.start || !v.end || v.start <= v.end, {
    message: '开始日期不能晚于结束日期',
    path: ['start'],
  });
type PurchaseProgress = Parameters<typeof pendingPurchase>[0];
/**
 * 按条件筛采购单要看的字段：采购单视图的单号、供应商、状态、日期，明细的名称规格和到货进度。
 * 服务端列表先按轻量行筛（modules/operations/server/ledger/purchase-rows.ts 的 purchaseListRows），不搜关键字时明细不带文字。
 */
type PurchaseMatchRow = Omit<PurchaseProgress, 'lines'> & {
  number: MaybeText;
  supplierId: number;
  supplierName: string;
  notes?: MaybeText;
  arrivalProgress?: string;
  orderDate: string;
  lines: (PurchaseProgress['lines'][number] & {
    name?: MaybeText;
    specification?: MaybeText;
    material?: MaybeText;
    flute?: MaybeText;
  })[];
};
/** 搜的字：关键字比单号、供应商、备注和明细文字；单号只比单号（换挂采购单时按单号找） */
function matchesText(row: PurchaseMatchRow, query: z.infer<typeof purchaseFilterSchema>) {
  // 没给要搜的字就不拼文字
  const has = (word: string | undefined, text: () => string) => !word || text().toLowerCase().includes(word.toLowerCase());
  return (
    has(query.q, () =>
      [
        row.number,
        row.supplierName,
        row.notes,
        ...row.lines.map((l) => [l.name, l.specification, l.material, l.flute].join(' ')),
      ].join(' '),
    ) && has(query.number, () => String(row.number ?? ''))
  );
}
export function matchesPurchase(row: PurchaseMatchRow, query: z.infer<typeof purchaseFilterSchema>) {
  return (
    matchesText(row, query) &&
    (!query.supplierId || row.supplierId === query.supplierId) &&
    (!query.supplierName ||
      row.supplierName.toLowerCase().includes(query.supplierName.toLowerCase())) &&
    (!query.status || row.status === query.status) &&
    (!query.businessStatus || row.businessStatus === query.businessStatus) &&
    (!query.arrivalProgress || row.arrivalProgress === query.arrivalProgress) &&
    (!query.start || row.orderDate >= query.start) &&
    (!query.end || row.orderDate <= query.end) &&
    (query.pending !== '1' || pendingPurchase(row))
  );
}
