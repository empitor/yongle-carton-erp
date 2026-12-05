import { rows as tableRows } from '../../schema/rows.js';
import { z } from 'zod';
import type { DatabaseSync } from 'node:sqlite';
import { centsSchema, requestIdSchema, versionSchema } from '../../shared/index.js';
import { DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE, dateSchema } from '../../../core/shared/index.js';
import type { FinanceEntry } from '../../shared/index.js';
import { clampPage, one, storedData } from '../../../core/server/index.js';
import { financeError } from './core.js';
import { obligationKinds } from './stored-values.js';

/** 名称、说明这类短文字最多几个字 */
const LABEL_MAX = 200;
/** 列表按状态筛时状态文字最多几个字 */
export const STATUS_FILTER_MAX = 30;

export const id = z.coerce.number().int().positive();
export const money = centsSchema.positive();
export const label = z.string().trim().min(1).max(LABEL_MAX);
export const request = z.strictObject({ requestId: requestIdSchema });
export const edit = request.extend({ version: versionSchema });
export const range = z.object({ from: dateSchema, to: dateSchema }).refine((v) => v.from <= v.to);
export const partyKind = z.enum(obligationKinds);
export const partyId = z.string().trim().min(1).max(100);
const listQuery = z.object({
  page: id.default(1),
  pageSize: id.max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  sort: z.enum(['newest', 'recent', 'oldest']).default('newest'),
});

export const dateOrder = (oldest: boolean) => oldest ? 'ORDER BY date ASC' : 'ORDER BY date DESC';
/** 财务分页列表的一页：这一页的行、实际页码（超出落到最后一页）、页大小、筛出来的总条数 */
export type FinancePage<T> = { rows: T[]; page: number; pageSize: number; filteredRecords: number };
/**
 * 按原来的排序方向分页，计数和读取由列表的调用方提供：整句得写在调用方的文件里交给 count、many，
 * “读也只由主人”检查才认得出读了哪些表（收 SQL 字符串的分页函数过不了这条检查）。
 */
export function pageQuery<T>(raw: unknown, query: {
  count(): number;
  read(oldest: boolean, limit: number, offset: number): T[];
}): FinancePage<T> {
  const { page: requested, pageSize, sort } = listQuery.parse(raw);
  const filteredRecords = query.count();
  const page = clampPage(requested, pageSize, filteredRecords);
  const rows = query.read(sort === 'oldest', pageSize, (page - 1) * pageSize);
  return { rows, page, pageSize, filteredRecords };
}

/**
 * 逐行还要解析存的 JSON 的分页列表：读不出来的行略过（view 走 core 的 storedData.readOrSkip，读不出来回 null），
 * 总条数和分页也不算它们。count、read 在 SQL 里排除 skipped() 给的那些（已知读不出来、内容没变的）；
 * 这一页又碰上新读不出来的，按新的名单整页重查（core 的 storedData.readablePage）。
 */
export function readablePageQuery<T, R>(raw: unknown, query: {
  skipped(): string[];
  count(skipped: string[]): number;
  read(skipped: string[], oldest: boolean, limit: number, offset: number): T[];
  view(row: T): R | null;
}): FinancePage<R> {
  return storedData.readablePage(query.skipped, (skipped) => {
    const page = pageQuery(raw, {
      count: () => query.count(skipped),
      read: (oldest, limit, offset) => query.read(skipped, oldest, limit, offset),
    });
    return { ...page, rows: page.rows.map((row) => query.view(row)).filter((row): row is R => row !== null) };
  });
}

/** 走编号查询的财务表。只接受明确登记的表名，行类型仍取自生成的结构。 */
type FinanceIdTable =
  | 'fin_allocations' | 'fin_assets' | 'fin_attachments' | 'fin_bad_debts' | 'fin_bank_rows' | 'fin_cash_accounts'
  | 'fin_cash_documents' | 'fin_deposit_actions' | 'fin_deposits' | 'fin_expenses' | 'fin_installments' | 'fin_interest'
  | 'fin_invoices' | 'fin_notes' | 'fin_obligations';
type FinanceIdRows = Pick<typeof tableRows, FinanceIdTable>;
const financeIdRows: FinanceIdRows = tableRows;
/** 按编号取财务表的一行，没有就报“财务记录不存在” */
export function row<K extends FinanceIdTable>(db: DatabaseSync, table: K, key: number): z.output<FinanceIdRows[K]>;
export function row(db: DatabaseSync, table: FinanceIdTable, key: number) {
  // 按表名取生成的行结构校验：返回的就是这张表的一行（上面的签名按表名给出类型）
  const found = one(db, financeIdRows[table], 'SELECT * FROM ' + table + ' WHERE id=?', key);
  if (found === undefined) financeError('财务记录不存在。', 404);
  return found;
}
/** 一条分录（摘要空着；要写摘要的 { ...entry(…), description }） */
export function entry(
  accountCode: string,
  debit: number,
  credit: number,
  auxiliary: FinanceEntry['auxiliary'] = null,
  cashFlow: string | null = null,
): FinanceEntry {
  return { accountCode, debit, credit, auxiliary, cashFlow, description: '' };
}
/** 分页接口一页一页读完（每页最多的条数），导出、报表要全部行时用。 */
export function allPages<T>(
  readPage: (paging: { page: number; pageSize: number }) => { rows: T[]; filteredRecords: number; pageSize?: number },
): T[] {
  const result: T[] = [];
  for (let page = 1; ; page++) {
    const data = readPage({ page, pageSize: MAX_PAGE_SIZE });
    result.push(...data.rows);
    if (page * (data.pageSize ?? MAX_PAGE_SIZE) >= data.filteredRecords) return result;
  }
}
