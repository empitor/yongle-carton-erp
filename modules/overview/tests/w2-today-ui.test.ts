// 今日页与经营概况前端逻辑（modules/overview/web/TodayRow.tsx、today-groups.ts、BusinessOverview.tsx）。
import '../../../shared/business-pages/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { pageParams } from '../../core/shared/index.js';
import { overviewOrderLinks } from '../web/BusinessOverview.js';
import TodayRow from '../web/TodayRow.js';
import { daysLate, specCheckOrders, todayGroups } from '../web/today-groups.js';

test('今日页：明细规格对不上的订单显示和订单详情“下一步”同一句提示，每张单只在一组里出现', () => {
  // 句子来自服务端 specMismatch / todo[].mismatches（和 orderNextSteps 的 notes 同一句），界面原样显示
  const sentence =
    '虚构彩箱：规格和产品现在的不一样，订单明细写的是 300×200×100，产品现在是 310×200×100，请核对这张订单的明细，核对好之前送不了货';
  const queue = {
    todo: [{ id: 2, group: 'ship', mismatches: [] }],
    specMismatch: [
      { id: 1, number: 'SO-虚构-1', mismatches: [sentence] },
      { id: 2, number: 'SO-虚构-2', mismatches: ['已经在“可发货”里的那张'] },
    ],
  };
  // 已进分组的（2 号）提示挂在那一行下面，不再单独列；没进分组的（1 号）列进“要核对订单”
  assert.deepEqual(
    specCheckOrders(queue).map((o) => o.id),
    [1],
  );
  assert.deepEqual(specCheckOrders({ todo: [] }), [], '老数据没有 specMismatch 也不出错');
  const html = renderToStaticMarkup(
    h(TodayRow, {
      row: { key: 's1', number: 'SO-虚构-1', main: '虚构客户 · 虚构彩箱', href: '#orders?order=1', hints: [sentence] },
    }),
  );
  assert.match(html, /<li class="td-row has-hint">/);
  assert.ok(html.includes('<p class="record-hint tone-warning">' + sentence + '</p>'), '用公共的黄色提示，整句显示');
  const plain = renderToStaticMarkup(
    h(TodayRow, { row: { key: 'o2', number: 'SO-虚构-2', main: '虚构客户', href: '#orders?order=2' } }),
  );
  assert.match(plain, /^<li class="td-row">/);
  assert.doesNotMatch(plain, /record-hint/, '没有提示的行不多出空的提示');
});

test('今日分组与逾期天数：纯计算直接调用', () => {
  const groups = todayGroups({
    data: {
      todo: [
        { id: 1, group: 'schedule', number: 'SO-虚构-1', customerName: '虚构客户', lines: [{ productName: '虚构箱' }], deliveryDate: '2026-11-01', lateDays: 2, step: { kind: 'schedule', label: '安排生产' } },
        { id: 2, group: 'ship', number: 'SO-虚构-2', customerName: '虚构客户', summary: '虚构箱 等2项', deliveryDate: '2026-11-20' },
      ],
      specMismatch: [],
      draftDeliveries: [{ id: 9, number: 'SH-虚构-9', customerName: '虚构客户', plannedDate: '2026-11-01' }],
      toOrder: [],
      arrivalsDue: [],
    },
    pendingConfirm: { rows: [], total: 0 },
    mail: { rows: [], total: 0 },
    imports: [],
    today: '2026-11-13',
  });
  const group = (id: string) => {
    const found = groups.find((g) => g.id === id);
    if (!found) throw new Error('今日页没有分组 ' + id);
    return found;
  };
  assert.equal(group('schedule').rows[0].action?.kind, 'step');
  assert.equal(group('schedule').rows[0].note, '交期 11-01');
  // 可发货：逾期的送货单（12 天）排在没逾期的订单前面
  assert.deepEqual(group('ship').rows.map((r) => [r.key, r.late, r.action?.kind]), [['d9', 12, 'export'], ['o2', undefined, 'ship']]);
  assert.deepEqual(daysLate('2026-11-01', '2026-11-13'), 12);
});

test('经营概况点“已发货”“已取消”、订单总数：拼出带 scope=all 和所选日期的订单页链接，待完成链接不带多余参数', () => {
  const links = overviewOrderLinks({ range: 'custom', start: '2026-11-01', end: '2026-11-30' });
  for (const href of [links.orders, links.status('已发货'), links.status('已取消')]) {
    const params = pageParams('orders', href);
    assert.equal(params.scope, 'all', href);
    assert.deepEqual([params.range, params.start, params.end], ['custom', '2026-11-01', '2026-11-30'], href);
  }
  assert.equal(pageParams('orders', links.status('已发货')).status, '已发货');
  assert.equal(pageParams('orders', links.status('已取消')).status, '已取消');
  assert.equal(links.pending, '#orders?range=all');
});
