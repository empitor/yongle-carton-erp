// 只管：records.summarize 的统计数字——按模块用各自记录适配的 metrics（订单的只数金额和按客户分、采购单未到数量、
// 库存面积、流水按库存品汇总），没有的给条数和按状态分。记录怎么筛在 records-filter.ts，按订单算用料张数在客户产品订单的适配里。
import type { Store } from '../../../core/server/index.js';
import { recordAdapters } from '../record-adapters.js';
import type { Fields } from './context.js';
import type { Module } from './record-rows.js';
import type { RecordFilters } from './records-filter.js';

/** 别的模块：条数和按状态分（有的模块没有状态） */
function statusSummary(rows: readonly Fields[]) {
  return {
    total: rows.length,
    byStatus: Object.fromEntries(
      [...new Set(rows.map((r) => r.status).filter(Boolean))].map((s) => [String(s), rows.filter((r) => r.status === s).length]),
    ),
  };
}

/** records.summarize：对已经筛好的记录按模块算统计数字。v、f 是 records-read.ts 解析好的参数和筛选条件。 */
export function summarizeRecords(store: Store, v: { module: Module; offset: number; limit: number }, f: RecordFilters, rows: readonly Fields[]) {
  const { metrics } = recordAdapters[v.module];
  return {
    module: v.module,
    filters: f,
    total: rows.length,
    metrics: metrics ? metrics(rows, { store, filters: f, page: { offset: v.offset, limit: v.limit } }) : statusSummary(rows),
  };
}
