import { readStockBatches } from './flow-api';
import type { FlowWebForApp } from './sockets/flow-web-for-app';

export const flowWebForApp: FlowWebForApp = { stockBatchFacts: { read: readStockBatches } };
