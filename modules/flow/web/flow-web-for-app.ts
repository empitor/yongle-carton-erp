import { productionViews, warehouseViews } from '../shared/flow-kinds.js';
import { readStockBatches } from './flow-api';
import type { FlowWebForApp } from './sockets/flow-web-for-app';

export const flowWebForApp: FlowWebForApp = {
  navigation: { productionViews, warehouseViews },
  stockBatchFacts: { read: readStockBatches },
};
