// 送货的收货厂区和三格只读收货信息（modules/flow/web/DeliverySiteFields.tsx，待送货编辑窗和安排送货窗共用）：
// 有厂区时说明三格由所选厂区带出、去客户档案改；客户还没有厂区时说先去客户档案新增；
// 没挂厂区的老单照单上原有的显示，不冒充默认厂区。虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import DeliverySiteFields from '../web/DeliverySiteFields.js';
import { deliverySites } from '../shared/delivery-plan.js';

const east = { id: 51, name: '虚构东厂', isDefault: true, contact: '王工', phone: '0001', address: '虚构一路', notes: '' };
const shown = (sites: (typeof east)[]) =>
  renderToStaticMarkup(h(DeliverySiteFields, { sites, siteId: null, change: () => undefined }));
const hints = (html: string) => [...html.matchAll(/<small class="form-field-hint">([^<]*)<\/small>/g)].map((m) => m[1]);

test('有厂区时收货厂区下面一句说明：三格由所选厂区带出，要改去客户档案编辑厂区', () => {
  const html = shown([east]);
  assert.deepEqual(hints(html), ['收货联系人、联系方式、收货地址由所选厂区带出，要改请到客户档案里编辑厂区。']);
  // 三格是由厂区带出的只读文字（output），不是看着像能填的输入框
  assert.doesNotMatch(html, /readOnly|readonly/);
  assert.ok(html.includes('<output class="wh-site-value" aria-label="收货地址">虚构一路</output>'));
  assert.equal((html.match(/<output class="wh-site-value"/g) || []).length, 3);
});

test('客户还没有厂区时选择框不能选，说明先在客户档案里新增厂区', () => {
  const html = shown([]);
  assert.deepEqual(hints(html), ['这个客户还没有厂区，先在客户档案里新增厂区。']);
  assert.match(html, /<select[^>]*disabled/);
  assert.equal((html.match(/<output class="wh-site-value" aria-label="[^"]+">—/g) || []).length, 3);
});

test('没挂厂区、有手填收货信息的老单：没选厂区时三格照单上原有的显示，下拉写明没挂厂区，不显示默认厂区', () => {
  const old = { siteId: null, address: '虚构手填地址', contact: '虚构赵工', phone: '0009' };
  const html = renderToStaticMarkup(h(DeliverySiteFields, { sites: [east], siteId: null, kept: deliverySites.kept(old), change: () => undefined }));
  assert.deepEqual(hints(html), ['这张单的收货信息是以前手填的，没挂厂区，保存时照旧留着；选了厂区就按厂区带出。']);
  assert.ok(html.includes('<output class="wh-site-value" aria-label="收货地址">虚构手填地址</output>'));
  assert.ok(html.includes('<option value="" selected="">单上原有的（没挂厂区）</option>'));
  assert.doesNotMatch(html, /虚构一路/);
  // 挂了厂区的、三项都空的不算
  assert.equal(deliverySites.kept({ ...old, siteId: 51 }), null);
  assert.equal(deliverySites.kept({ siteId: null, address: ' ', contact: '', phone: '' }), null);
});

test('编辑窗和服务端保存同一个判断（deliverySites.keptFor）：换走客户不再用单上原有的，换回原客户又照单上原有的；选了厂区就按厂区', () => {
  const original = { customerId: 7, siteId: null, address: '虚构手填地址', contact: '虚构赵工', phone: '0009' };
  const own = deliverySites.kept(original);
  assert.ok(own);
  assert.deepEqual(deliverySites.keptFor(original, { customerId: 7, siteId: null }), own);
  assert.equal(deliverySites.keptFor(original, { customerId: 8, siteId: null }), null, '换了客户');
  assert.deepEqual(deliverySites.keptFor(original, { customerId: 7, siteId: null }), own, '换回原客户');
  assert.equal(deliverySites.keptFor(original, { customerId: 7, siteId: 51 }), null, '选了厂区');
  assert.equal(deliverySites.keptFor(null, { customerId: 7, siteId: null }), null, '新建的没有原单');
});
