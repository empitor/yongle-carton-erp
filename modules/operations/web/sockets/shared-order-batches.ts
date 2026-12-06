/**
 * 形状（不是插座）：几家前端插座都有的订货单请求：读待到货的、读一份、按订货单登记到货（operationsWebForFlow、operationsWebForImport）。
 */
import type { OperationsApi } from '../../shared/index.js';

/** 待到货的订货单 */
export type ReadOrderBatches = () => Promise<OperationsApi['GET /order-batches']['response']>;
/** 读一份订货单 */
export type ReadOrderBatch = (id: number) => Promise<OperationsApi['GET /order-batches/:id']['response']>;
/** 按订货单登记到货（服务端按下单先后分到各张采购单） */
export type ReceiveOrderBatch = (
  batch: { id: number },
  body: OperationsApi['POST /order-batches/:id/receive']['body'],
) => Promise<OperationsApi['POST /order-batches/:id/receive']['response']>;
