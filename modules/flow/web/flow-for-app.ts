import { readStockBatches } from './flow-api';
import type { FlowForApp } from './sockets/flow-for-app';

export const flowForApp: FlowForApp = { stockBatchFacts: { read: readStockBatches } };
