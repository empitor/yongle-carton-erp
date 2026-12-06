import type { OperationsApi, OrderBatchView, ScheduleEntry } from '../../shared/index.js';
import type { UiComponent } from '../../../core/web/index';

/** 到货安排的一段：数量（和库存一样的数量文本）+ 截止日期 */
export type ScheduleDraft = { quantity: string; dueDate: string };
/** 窗口里每行纸板正在填的到货安排，按行的合并依据（key）记 */
export type RowDrafts = Record<string, ScheduleDraft[]>;
/** 订货单视图、导出预览里一行的到货安排一段：系统补的“日期未定”那段带 implicit */
type ScheduleSegment = Pick<ScheduleEntry, 'quantityUnits' | 'dueDate'> & { implicit?: boolean };
/** 订货单、导出预览的一行里到货安排要用的：合并依据、名称、订购数、现有的到货安排 */
export type ScheduleRow = { key: string; name: string; orderedUnits: number; schedule: readonly ScheduleSegment[] };
/** 订货单一行显示的：名称、规格、订购数量和单位（订货单详情、导出预览的行都有） */
export type SheetRow = Pick<OrderBatchView['rows'][number], 'name' | 'specification' | 'orderedUnits' | 'unit'> &
  Partial<Pick<OperationsApi['POST /order-batches/draft']['response']['rows'][number], 'unitPrice' | 'priceBasis'>>;
/** 已经订过货的那份订货单（重新导出时带着）：编号、单号、版本 */
type DraftBatch = NonNullable<OperationsApi['POST /order-batches/draft']['response']['batch']>;

/** 交给单据导出前端的：导出订货单窗排订货单、改到货安排，订货单的一行和排到货的草稿 */
export type OperationsWebForDocuments = {
  /** 导出订货单前按几张采购单排一份（已订过货的带着原批次） */
  draftOrderBatch(purchaseIds: number[]): Promise<OperationsApi['POST /order-batches/draft']['response']>;
  /** 改到货安排（分几次到、各到多少），带读到时的版本号 */
  scheduleOrderBatch(
    batch: { id: number; version: number },
    schedule: OperationsApi['PUT /order-batches/:id/schedule']['body']['schedule'],
  ): Promise<OperationsApi['PUT /order-batches/:id/schedule']['response']>;
  /** 到货安排存进批次后，窗口里记着的批次换成服务端返回的新版本（没有返回时照旧） */
  batchAfterSave<Saved extends Pick<OrderBatchView, 'version'>>(batch: DraftBatch, saved: Saved | null): DraftBatch;
  /** 订货单的一行纸板和它的分批到货安排 */
  OrderSheetRow: UiComponent<{ row: SheetRow; value: ScheduleDraft[]; disabled: boolean; onChange: (v: ScheduleDraft[]) => void }>;
  /** 从各行现有的到货安排取出可编辑的几段 */
  rowDrafts(rows: readonly ScheduleRow[]): RowDrafts;
  /** 提交给服务端的到货安排 */
  scheduleBody(drafts: RowDrafts): { rowKey: string; quantity: string; dueDate: string }[];
  /** 到货安排填得不对时给人看的第一句；都对回空字 */
  scheduleProblem(rows: readonly ScheduleRow[], drafts: RowDrafts): string;
};
