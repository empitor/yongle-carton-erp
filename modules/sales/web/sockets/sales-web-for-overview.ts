import type { MarksApi, RecordStatusAction, RecordsApi } from '../../shared/index.js';
import type { Tone, UiComponent } from '../../../core/web/index';
import type { DatePreset } from '../../../core/shared/index';
import type { SalesRecordDialog } from './sales-slots';

/** 唛头卡片要的几项 */
type MarkCardData = Pick<MarksApi['GET /products/:id/marks']['response'][number], 'id' | 'page' | 'title' | 'fileName'>;

/** 业务总览（今日页、总览、相关业务）用的订单件 */
export type SalesWebForOverview = {
  /** 订单列表的筛选从地址读：总览的日期范围、客户跟着订单页 */
  readListFilters(hash?: string): { preset: DatePreset; start: string; end: string; customerId: string };
  /** 待确认的订单，按交期排的前 size 张，带条数 */
  loadPendingConfirm(size: number): Promise<RecordsApi['GET /orders?withMetrics=1']['response']>;
  /** 改订单状态（确认、退回、取消、恢复）：带读到时的版本号；取消要原因 */
  changeOrderStatus(
    row: { id: number; version: number },
    action: RecordStatusAction,
    reason?: string,
  ): Promise<RecordsApi[`POST /orders/:id/${RecordStatusAction}`]['response']>;
  /** 订单“下一步”（kind 是哪一步，params 是开窗带的参数）用哪个办理窗口打开；没有窗口的回 null（去订单页） */
  orderStepDialog(orderId: number, step: { kind: string; params?: Record<string, string> }): SalesRecordDialog | null;
  /** 订单状态的颜色 */
  statusTone(status: string | null | undefined): Tone;
  /** 唛头卡片，只看 */
  MarkCards: UiComponent<{ marks: readonly MarkCardData[] }>;
};
