// 插座 lifecycleParts 的验收测试（插座在 modules/lifecycle/web/sockets/lifecycle-parts.ts）：只经 modules/lifecycle/web/index.ts 拿插座值。
// 列表的批量归档恢复走基础插槽 recordLifecycle、办完怎么说、删除影响清单。虚构数据，不连服务。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import '../../../../shared/business-management/index.js';
import { SlotProvider, type Slots } from '../../../core/web/index.js';
import { stubBrowser } from '../../../../tests/support/browser-fixture.js';
import { lifecycleParts, lifecycleWebForApp } from '../../web/index.js';

type Hook = ReturnType<typeof lifecycleParts.useRecordLifecycle>;
const rows = [{ id: 1, version: 2, name: '虚构客户甲' }];

/** 静态渲染一次拿到 hook 的结果，再在渲染外点“归档”：插槽给 slots，选项的回调都记下来 */
function lifecycleWith(slots: Slots) {
  const calls: string[] = [];
  let hook: Hook | undefined;
  function Probe() {
    hook = lifecycleParts.useRecordLifecycle({
      entity: 'customers',
      noun: { noun: '客户', unit: '个' },
      changed: (message) => calls.push('changed ' + message),
      setMessage: (text, tone) => calls.push('message ' + text + ' ' + tone),
      setSelected: (ids) => calls.push('selected ' + ids.join(',')),
    });
    return null;
  }
  renderToStaticMarkup(h(SlotProvider, { value: slots }, h(Probe)));
  assert.ok(hook);
  return { hook, calls };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('列表的批量归档：交给插槽 recordLifecycle 办，按结果提示、留下没办成的勾选，再通知业务数据变了', async () => {
  const browser = stubBrowser();
  const changed: string[] = [];
  window.addEventListener('erp-business-changed', () => changed.push('changed'));
  try {
    const asked: Parameters<typeof lifecycleWebForApp.recordLifecycle>[0][] = [];
    const { hook, calls } = lifecycleWith({
      recordLifecycle: async (props) => {
        asked.push(props);
        return { failed: [], notice: '已归档 虚构客户甲。', problem: '', tone: 'danger' };
      },
    });
    assert.equal(hook.busy, false);
    hook.execute({ action: 'archive', rows });
    await settle();
    assert.deepEqual(asked.map((a) => [a.entity, a.action, a.rows]), [['customers', 'archive', rows]]);
    assert.deepEqual(calls, ['message  danger', 'selected ', 'changed 已归档 虚构客户甲。']);
    assert.deepEqual(changed, ['changed']);
  } finally {
    browser.restore();
  }
});

test('列表的批量归档：插槽没装上时说一句中文，不悄悄跳过', async () => {
  const { hook, calls } = lifecycleWith({});
  hook.execute({ action: 'restore', rows });
  await settle();
  assert.deepEqual(calls, ['message 归档入口没有装上，请刷新页面后重试。 undefined']);
});

test('归档恢复办完怎么说：全办成说名字或条数，全没办成说原因用危险色，办成一部分用提醒色', () => {
  const name = (id: number) => '虚构' + id;
  const all = lifecycleParts.lifecycleOutcome('archive', [{ id: 1, success: true }], name, '张');
  assert.deepEqual(all, { failed: [], notice: '已归档 虚构1，在列表的“已归档”里能找到和恢复。', problem: '', tone: 'danger' });
  const none = lifecycleParts.lifecycleOutcome('restore', [{ id: 2, success: false, message: '记录已修改，请刷新。' }], name, '张');
  assert.equal(none.problem, '虚构2 没能恢复：记录已修改，请刷新。');
  assert.equal(none.tone, 'danger');
  const some = lifecycleParts.lifecycleOutcome('archive', [{ id: 1, success: true }, { id: 2, success: false, message: '还没核对。' }], name, '张');
  assert.equal(some.problem, '已归档 1 张；1 张没能归档。虚构2：还没核对。');
  assert.equal(some.tone, 'warning');
  assert.deepEqual(some.failed.map((r) => r.id), [2]);
});

test('删除影响：顶上一句汇总，逐条列会删除的记录', () => {
  const html = renderToStaticMarkup(
    h(lifecycleParts.DeletionImpact, {
      plan: {
        impact: [{ table: 'customers', id: 1, name: '虚构客户甲', action: 'delete' }],
        selection: { module: 'customers', items: [{ id: 1 }] },
      },
    }),
  );
  assert.match(html, /会删除 1/);
  assert.match(html, /虚构客户甲/);
});
