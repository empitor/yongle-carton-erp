/**
 * 带参数的地址打开登记（跨模块页面登记）：库存记录用单据主人登记的名称和地址打开生产任务和完工记录。
 */
import '../../shared/business-pages/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageRegistry } from '../../modules/core/shared/index.js';

test('库存记录用单据主人登记的名称和地址打开生产任务和完工记录', () => {
  assert.deepEqual(pageRegistry.recordLink('task', 29), { name: '生产任务', href: '#production?doc=29' });
  assert.deepEqual(pageRegistry.recordLink('production', 30), { name: '完工记录', href: '#production?view=production&doc=30' });
  assert.equal(pageRegistry.recordLink('manual', 29), null);
});
