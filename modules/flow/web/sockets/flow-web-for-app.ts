import type { FlowApi } from '../../shared/index.js';

/** 装配填进插槽 stockBatchFacts 的：成品库存品的批次（每次完工入库一批） */
export type FlowWebForApp = {
  stockBatchFacts: {
    /** all 为真时连估计已发完的一起列全 */
    read(stockId: number, all: boolean): Promise<FlowApi['GET /flow/stock-batches/:id']['response']>;
  };
};
