import { Suspense } from 'react';
import { type BusinessSlotTypes, BusinessSlots } from '../modules/core/web/index';
import { FlowPage } from './lazy-pages';

export type RecordDialog =
  | { type: 'flow'; mode: 'production' | 'delivery'; params: Record<string, string> }
  | { type: 'purchase'; orderId: number; productIds: number[] }
  | { type: 'delivery'; orderIds?: number[]; stockIds?: number[] }
  | { type: 'task'; orderIds?: number[]; products?: { id: number; name: string }[] }
  | { type: 'order-sheet'; purchaseIds: number[] }
  | { type: 'receive'; purchaseId: number };

/**
 * 把办理窗口画出来（按需加载）。close：窗口关了；done：办成了，带一句结果。
 * 安排订料、单据窗口自己提示结果，只调 close。
 */
export function RecordDialogView({
  dialog,
  close,
  done,
}: BusinessSlotTypes['RecordDialogProps']) {
  return (
    <Suspense fallback={null}>
      {dialog.type === 'flow' && (
        <FlowPage
          key={dialog.mode + JSON.stringify(dialog.params)}
          mode={dialog.mode}
          dialogOnly
          launch={dialog.params}
          onClose={close}
        />
      )}
      {dialog.type === 'purchase' && (
        <BusinessSlots.PurchaseLaunch orderIds={[dialog.orderId]} productIds={dialog.productIds} close={close} />
      )}
      {dialog.type === 'delivery' && (
        <BusinessSlots.DeliveryPlan orderIds={dialog.orderIds} stockIds={dialog.stockIds} close={close} done={done} />
      )}
      {dialog.type === 'task' && (
        <BusinessSlots.TaskPlan orderIds={dialog.orderIds} products={dialog.products} close={close} done={done} />
      )}
      {dialog.type === 'order-sheet' && (
        <BusinessSlots.DocumentExport kind="purchase" purchaseIds={dialog.purchaseIds} close={close} done={done} />
      )}
      {dialog.type === 'receive' && <BusinessSlots.BatchReceive purchaseId={dialog.purchaseId} close={close} done={done} />}
    </Suspense>
  );
}
