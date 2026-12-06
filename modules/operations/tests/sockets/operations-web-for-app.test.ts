// 插座 operationsWebForApp 的验收测试（插座在 modules/operations/web/sockets/operations-web-for-app.ts）：只经 modules/operations/web/index.ts 拿插座值。
// 首屏的搜索面板读档案：发哪个地址、带什么查询参数。替身 fetch，虚构数据。
import { test } from 'node:test';
import { operationsWebForApp } from '../../web/index.js';
import { checkCatalog } from './shared-catalog-checks.js';

test('档案清单：供应商、采购单、没到齐的采购单、库存品各读各的地址', async () => {
  await checkCatalog(operationsWebForApp.catalog);
});