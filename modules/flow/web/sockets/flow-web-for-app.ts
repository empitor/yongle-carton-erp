import type { FlowApi } from '../../shared/index.js';
import type { productionViews, warehouseViews } from '../../shared/flow-kinds.js';

/** 交给装配的：插槽 stockBatchFacts 填的成品库存批次，导航（侧栏、手机底栏）上生产、仓库的几个视图 */
export type FlowWebForApp = {
  /** 生产、仓库页下的几个视图（名字、地址、当前是不是这个视图） */
  navigation: { productionViews: typeof productionViews; warehouseViews: typeof warehouseViews };
  /** 成品库存品的批次（每次完工入库一批） */
  stockBatchFacts: {
    /** all 为真时连估计已发完的一起列全 */
    read(stockId: number, all: boolean): Promise<FlowApi['GET /flow/stock-batches/:id']['response']>;
  };
};
