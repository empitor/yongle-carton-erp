import type { WorkbenchApi, orderNextSteps } from '../../shared/index.js';

type Related = WorkbenchApi['GET /business/:entity/:id/related']['response'];
/** 订单、采购单各自的关联单据：订单带唛头和生产送货，采购单带到货记录 */
export type RelatedOf = {
  orders: Extract<Related, { marks: unknown }>;
  purchases: Extract<Related, { arrivals: unknown }>;
};

/** 装配填进插槽 related 的：详情、排产、订料按需读的关联单据，和算订单“下一步”的函数 */
export type OverviewWebForApp = {
  related: {
    /** 这类记录有没有关联单据可读 */
    supports(entity: string): entity is keyof RelatedOf;
    read<E extends keyof RelatedOf>(entity: E, id: number): Promise<RelatedOf[E]>;
    /** 算订单“下一步”的函数（点了才下载） */
    loadOrderPlanner(): Promise<typeof orderNextSteps>;
  };
};
