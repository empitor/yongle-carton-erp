// 交给业务总览前端的（插座 sockets/operations-web-for-overview.ts），经 index.ts 对外：采购单状态的颜色、今日页的两个订货单按钮
import { BatchReceiveButton, OrderBatchButton } from './BatchCard';
import type { OperationsWebForOverview } from './sockets/operations-web-for-overview';
import { operationsStatusTone } from './status-tone';

export const operationsWebForOverview: OperationsWebForOverview = { statusTone: operationsStatusTone, BatchReceiveButton, OrderBatchButton };
