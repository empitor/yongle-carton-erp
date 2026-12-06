import { call, readCatalog } from '../../core/web/index';
import { flowWebForImport } from '../../flow/web/index';
import { flowViewSchema } from '../../flow/shared/index.js';
import { operationsCatalogReads, operationsOrderBatches } from '../../operations/web/index';
import type { ImportsApi } from '../shared/index';

/**
 * 到货单类型要用的业务请求：对照的档案、已登记的到货单和原件识别记录、登记到货。
 * 单据、订货单的请求走单据流转（modules/flow/web）、采购库存（modules/operations/web）的接口；原件识别记录是识别导入自己的地址（接口表 imports-api.ts）。
 */
const imports = call<ImportsApi>();

/** 到货识别要对照的档案：供应商、采购单、库存品、还没到齐的订货单 */
export const readArrivalCatalog = () =>
  Promise.all([readCatalog(operationsCatalogReads.catalog, ['suppliers', 'purchases', 'items']), operationsOrderBatches.readOrderBatches()]).then(
    ([catalog, batches]) => ({ ...catalog, batches }),
  );
/** 到货识别对照的档案（readArrivalCatalog 的回答） */
export type ArrivalCatalog = Awaited<ReturnType<typeof readArrivalCatalog>>;

export const readArrivalDoc = (id: number) => flowWebForImport.readFlow(id);
export const readArrivalSource = (sourceId: string) => imports('GET /flow/sources/:sourceId', { params: { sourceId } });
export const readOrderBatch = (id: number) => operationsOrderBatches.readOrderBatch(id);

/** 按订货单登记到货（服务端按订货单分到各张采购单） */
export async function receiveOrderBatch(batch: { id: number }, body: Parameters<typeof operationsOrderBatches.receiveOrderBatch>[1]) {
  const received = await operationsOrderBatches.receiveOrderBatch(batch, body);
  return { ...received, arrival: flowViewSchema('arrival').parse(received.arrival) };
}

/** 不挂订货单的到货单的正文：到货的录入内容加请求号，改写时再带版本号 */
type ArrivalDocBody = Parameters<typeof flowWebForImport.createFlow>[1];
/** 不挂订货单的到货单：没有 id 是新登记，有 id 是改写这张 */
export const saveArrivalDoc = (input: { id?: number }, body: ArrivalDocBody) =>
  input.id ? flowWebForImport.updateFlow(input.id, body) : flowWebForImport.createFlow('arrival', body);
