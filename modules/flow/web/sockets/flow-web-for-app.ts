import type { FlowApi } from '../../shared/index.js';

/** 生产、仓库页下的一个子视图：名字、地址、地址是不是这个视图 */
export type SubView = { readonly id: string; readonly label: string; readonly href: string; readonly active: (route: string) => boolean };

/** 交给装配的：插槽 stockBatchFacts 填的成品库存批次，导航（侧栏、手机底栏）上生产、仓库的几个视图 */
export type FlowWebForApp = {
  /** 生产、仓库页下的几个视图（名字、地址、当前是不是这个视图），按导航上的先后 */
  navigation: {
    productionViews: readonly (SubView & { readonly id: 'task' | 'production' })[];
    warehouseViews: readonly (SubView & { readonly id: 'stock' | 'arrivals' | 'deliveries' | 'flow' })[];
  };
  /** 成品库存品的批次（每次完工入库一批） */
  stockBatchFacts: {
    /** all 为真时连估计已发完的一起列全 */
    read(stockId: number, all: boolean): Promise<FlowApi['GET /flow/stock-batches/:id']['response']>;
  };
};
