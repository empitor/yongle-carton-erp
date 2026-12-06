import type { OperationsApi, OrderBatchView, ScheduleEntry, StockItemView } from '../../shared/index.js';
import type { Tone, UiComponent } from '../../../core/web/index';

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

/** 数据管理、业务总览、单据流转、单据导出嵌的采购库存小件 */
export type OperationsParts = {
  /** 出入库 / 盘点窗：库存页和数据管理都开它 */
  MovementDialog: UiComponent<{
    item: Pick<StockItemView, 'id' | 'version' | 'name' | 'quantity' | 'unit'>;
    close: () => void;
    saved: () => void;
  }>;
  /** “登记到货”按钮：按采购单或订货单开登记到货窗 */
  BatchReceiveButton: UiComponent<{ purchaseId?: number; batchId?: number; primary?: boolean; label?: string }>;
  /** “导出订货单”按钮：按几张采购单开导出窗 */
  OrderBatchButton: UiComponent<{ purchaseIds: number[]; primary?: boolean; label?: string }>;
  /** 订货单的一行纸板和它的分批到货安排 */
  OrderSheetRow: UiComponent<{ row: SheetRow; value: ScheduleDraft[]; disabled: boolean; onChange: (v: ScheduleDraft[]) => void }>;
  /** 从各行现有的到货安排取出可编辑的几段 */
  rowDrafts(rows: readonly ScheduleRow[]): RowDrafts;
  /** 提交给服务端的到货安排 */
  scheduleBody(drafts: RowDrafts): { rowKey: string; quantity: string; dueDate: string }[];
  /** 到货安排填得不对时给人看的第一句；都对回空字 */
  scheduleProblem(rows: readonly ScheduleRow[], drafts: RowDrafts): string;
  /** 采购单状态的颜色 */
  statusTone(status: string | null | undefined): Tone;
  /** 库存品里原材料、成品混着时：只取成品，再按产品取 */
  finishedStockByProduct<T extends { kind?: string; productId?: number | null }>(items: readonly T[]): Map<number, T>;
};
