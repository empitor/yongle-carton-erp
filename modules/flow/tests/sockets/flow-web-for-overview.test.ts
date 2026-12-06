// 插座 flowWebForOverview 的验收测试（插座在 modules/flow/web/sockets/flow-web-for-overview.ts）：只经 modules/flow/web/index.ts 拿插座值。
// 业务总览要的：读一张单据、单据状态的颜色。替身 fetch，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowWebForOverview } from '../../web/index.js';
import { checkReadFlow } from './shared-documents-checks.js';

test('读一张单据', async () => {
  await checkReadFlow(flowWebForOverview.readFlow);
});

test('单据状态的颜色：已入库是好的，已撤销是坏的', () => {
  assert.equal(flowWebForOverview.statusTone('已入库'), 'success');
  assert.equal(flowWebForOverview.statusTone('已撤销'), 'danger');
});
