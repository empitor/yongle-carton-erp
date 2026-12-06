import { purchaseStatusRules } from '../shared/index.js';
import { type RecordStatusAction } from '../../sales/shared/index.js';
import { pageHref } from '../../core/shared/index';
import type { ActionContext, RecordAction, RecordKitTypes } from '../../core/web/index';
import { newPurchaseFrom } from './launch';
import type { OperationsRecordDialog, PurchasePlan } from './sockets/operations-slots';

/** 采购库存详情头部动作的上下文：下一步是采购单的，办理窗口是本模块定的那几种 */
type Context<R> = ActionContext<R, RecordStatusAction, PurchasePlan, OperationsRecordDialog>;

/** 采购单的动作只看这几项（采购单视图在modules/operations/shared/stock-flow-views.ts 的 PurchaseView） */
type PurchaseRow = { id: number; number: string; businessStatus: string; arrivalProgress: string; receipts?: readonly unknown[] };

export function purchaseActions(c: Context<PurchaseRow>): RecordKitTypes['ActionLists'] {
  const { row, working, localAdmin } = c;
  const status = row.businessStatus,
    received = !!row.receipts?.length;
  const steps: RecordAction[] = [],
    extra: RecordAction[] = [],
    danger: RecordAction[] = [];
  const orderSheet = () => c.setDialog({ type: 'order-sheet', purchaseIds: [row.id] });
  const allowed = (action: RecordStatusAction) => purchaseStatusRules[action].from.includes(status);
  // 待订货：下一步导出订货单，也能不导出直接确认
  if (allowed('confirm')) {
    steps.push({ label: '导出订货单', onClick: orderSheet });
    extra.push({
      label: '不导出，直接改成待到货',
      disabled: working,
      onClick: () => c.saveStatus('confirm', '采购单 ' + row.number + ' 已改成待到货，到货页能看到。'),
    });
  }
  if (status === '已订货' && row.arrivalProgress !== '全部到货')
    steps.push({ label: '登记到货', onClick: () => c.setDialog({ type: 'receive', purchaseId: row.id }) });
  if (status === '已订货') {
    extra.push({ label: '重新导出订货单', onClick: orderSheet });
    extra.push({ label: '到货记录', href: pageHref('warehouse', { arrivals: true, purchase: row.id }) });
  }
  if (allowed('revert') && !received)
    extra.push({ label: '退回待订货', disabled: working, onClick: () => c.saveStatus('revert', '采购单 ' + row.number + ' 已退回待订货。') });
  if (allowed('reinstate'))
    extra.push({
      label: '恢复为待订货',
      disabled: working || (received && !localAdmin),
      onClick: () => c.saveStatus('reinstate', '采购单 ' + row.number + ' 已恢复。'),
    });
  if (allowed('cancel') && !(row.arrivalProgress === '全部到货' && !localAdmin))
    danger.push({
      label: '取消采购单',
      danger: true,
      disabled: working,
      onClick: () =>
        c.ask(
          '取消采购单 ' + row.number,
          received
            ? '已经到的货和库存保留不动，没到的不再等；以后可以在“更多”里恢复。'
            : '取消后不再等这张采购单的货；以后可以在“更多”里恢复为待订货。',
          '取消采购单',
          '采购单 ' + row.number + ' 已取消。',
        ),
    });
  return { steps, extra, danger, leadEdit: true };
}

/** 库存品：原材料安排订料、成品安排送货；“编辑”只改档案、用得少，收进更多 */
export function stockActions(c: Context<{ id: number; kind: string }>, live: boolean): RecordKitTypes['ActionLists'] {
  const { row } = c;
  const steps: RecordAction[] = live
    ? [
        row.kind === 'raw'
          ? { label: '安排订料', onClick: () => newPurchaseFrom({ stockIds: [row.id] }) }
          : { label: '安排送货', onClick: () => c.setDialog({ type: 'delivery', stockIds: [row.id] }) },
      ]
    : [];
  return { steps, extra: [c.edit], danger: [], leadEdit: false };
}

export const supplierActions = (c: Context<{ id: number }>): RecordKitTypes['ActionLists'] => ({
  steps: [{ label: '新建采购单', onClick: () => newPurchaseFrom({ supplierId: c.row.id }) }],
  extra: [],
  danger: [],
  leadEdit: true,
});
