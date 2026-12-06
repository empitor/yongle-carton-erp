// 插座 operationsWebForImport 的验收测试（插座在 modules/operations/web/sockets/operations-web-for-import.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 到货单识别读档案、读订货单、按订货单登记到货：发哪个地址、什么方法、带什么正文。替身 fetch，虚构数据。
import { test } from 'node:test';
import { operationsWebForImport as web } from '../../web/index.js';
import { checkCatalog } from './shared-catalog-checks.js';
import { checkOrderBatchReads } from './shared-order-batches-checks.js';

test('档案清单：供应商、采购单、没到齐的采购单、库存品各读各的地址', async () => {
  await checkCatalog(web.catalog);
});

test('订货单：读待到货的、读一份、按订货单登记到货', async () => {
  await checkOrderBatchReads({ readOrderBatches: web.readOrderBatches, readOrderBatch: web.readOrderBatch, receiveOrderBatch: web.receiveOrderBatch });
});