import { Suspense } from 'react';
import { componentSlot } from '../modules/core/web/index';
import { FlowPage } from './lazy-pages';

export type RecordDialog =
  | { type: 'flow'; mode: 'production' | 'delivery'; params: Record<string, string> }
  | { type: 'purchase'; orderId: number; productIds: number[] }
  | { type: 'delivery'; orderIds?: number[]; stockIds?: number[] }
  | { type: 'task'; orderIds?: number[]; products?: { id: number; name: string }[] }
  | { type: 'order-sheet'; purchaseIds: number[] }
  | { type: 'receive'; purchaseId: number };

/** 几个办理窗口：从装配填的插槽里取（src/slots.ts） */
const Slot = {
  PurchaseLaunch: componentSlot((s) => s.PurchaseLaunch),
  DeliveryPlan: componentSlot((s) => s.DeliveryPlan),
  TaskPlan: componentSlot((s) => s.TaskPlan),
  DocumentExport: componentSlot((s) => s.DocumentExport),
  BatchReceive: componentSlot((s) => s.BatchReceive),
};

/**
 * 把办理窗口画出来（按需加载）。close：窗口关了；done：办成了，带一句结果。
 * 安排订料、单据窗口自己提示结果，只调 close。
 */
export function RecordDialogView({
  dialog,
  close,
  done,
}: { dialog: RecordDialog; close(): void; done(message: string): void }) {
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
        <Slot.PurchaseLaunch orderIds={[dialog.orderId]} productIds={dialog.productIds} close={close} />
      )}
      {dialog.type === 'delivery' && (
        <Slot.DeliveryPlan orderIds={dialog.orderIds} stockIds={dialog.stockIds} close={close} done={done} />
      )}
      {dialog.type === 'task' && (
        <Slot.TaskPlan orderIds={dialog.orderIds} products={dialog.products} close={close} done={done} />
      )}
      {dialog.type === 'order-sheet' && (
        <Slot.DocumentExport kind="purchase" purchaseIds={dialog.purchaseIds} close={close} done={done} />
      )}
      {dialog.type === 'receive' && <Slot.BatchReceive purchaseId={dialog.purchaseId} close={close} done={done} />}
    </Suspense>
  );
}
