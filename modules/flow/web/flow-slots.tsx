// 单据流转给别的模块页面填的组件插槽（装配从 pages.ts 按需加载后填进 modules/core/web/slots.tsx）：
// 仓储页的到货和送货、安排送货、登记到货、安排生产、到货更正、完工说明、到货记录
import { lazy, type ComponentProps } from 'react';
import { ReceiptHistory } from './FulfillmentDetails';
import { ArrivalCorrection, CompletionInfoDialog } from './RecordSlots';
import WarehouseDocuments from './WarehouseRecords';

// 三个窗口点了才下载。装配那头已经用 lazy 包过 pages.ts，React 不认 lazy 套 lazy，这里包一层普通组件
const DeliveryPlanDialog = lazy(() => import('./DeliveryPlanDialog'));
const BatchReceiveDialog = lazy(() => import('./BatchReceiveDialog'));
const TaskPlanDialog = lazy(() => import('./TaskPlanDialog'));

function DeliveryPlan(props: ComponentProps<typeof DeliveryPlanDialog>) {
  return <DeliveryPlanDialog {...props} />;
}

function BatchReceive(props: ComponentProps<typeof BatchReceiveDialog>) {
  return <BatchReceiveDialog {...props} />;
}

function TaskPlan(props: ComponentProps<typeof TaskPlanDialog>) {
  return <TaskPlanDialog {...props} />;
}

export const FlowSlots = {
  WarehouseDocuments,
  DeliveryPlan,
  BatchReceive,
  TaskPlan,
  ArrivalCorrection,
  CompletionInfoDialog,
  ReceiptHistory,
};
