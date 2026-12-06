// 插座 flowWebForAdmin 的验收测试（插座在 modules/flow/web/sockets/flow-web-for-admin.ts）：只经 modules/flow/web/index.ts 拿插座值。
// 数据管理改单据用的：能不能更正、更正按钮、说明存完的一句，换客户时的厂区、存的状态和叫法、字段引用。不连服务，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flowWebForAdmin } from '../../web/index.js';

test('更正和说明：能不能更正、更正按钮、说明存完的一句', () => {
  assert.equal(flowWebForAdmin.isCorrectable('arrival'), true);
  assert.equal(flowWebForAdmin.isCorrectable('task'), false);
  assert.equal(flowWebForAdmin.correctLabel('delivery'), '更正送货单');
  assert.equal(flowWebForAdmin.infoSavedMessage('production', { number: 'WG-虚构-1', changed: true }), '完工单 WG-虚构-1 已保存，库存没有变。');
  assert.equal(flowWebForAdmin.infoSavedMessage('arrival', { number: 'DH-虚构-1', changed: false }), '内容没有变化。');
});

test('改单据：换了客户厂区清空、没换不动；存的状态四种；待核对和已确认按单据种类叫；引用单据和原件的栏目', () => {
  const { deliverySites, flowStates, pendingLabels, storedFlowStatusName, references } = flowWebForAdmin;
  assert.deepEqual(deliverySites.changeCustomer(1, 2), { siteId: null });
  assert.deepEqual(deliverySites.changeCustomer(1, 1), {});
  assert.deepEqual(Object.keys(flowStates).sort(), ['cancelled', 'confirmed', 'draft', 'reversed']);
  assert.equal(pendingLabels.delivery, '待送货');
  assert.equal(storedFlowStatusName('delivery', 'draft'), '待送货');
  assert.equal(storedFlowStatusName('delivery', 'confirmed'), '已出库');
  assert.equal(storedFlowStatusName('arrival', 'reversed'), '已撤销');
  assert.equal(references.taskId.table, 'flow_documents');
  assert.equal(references.sourceId.table, 'flow_sources');
});
