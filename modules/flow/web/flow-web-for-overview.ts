// 交给业务总览前端的（插座 sockets/flow-web-for-overview.ts），经 index.ts 对外：读单据、单据状态的颜色。只引请求和文字，不带窗口
import { readFlow } from './flow-api';
import { flowStatusTone } from './status-tone';
import type { FlowWebForOverview } from './sockets/flow-web-for-overview';

export const flowWebForOverview: FlowWebForOverview = { readFlow, statusTone: flowStatusTone };
