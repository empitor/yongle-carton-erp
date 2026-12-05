// 财务接口的输入没过校验：和全站一个写法（server/http-errors.ts 的 apiErrorHandler → userError），按财务的栏目叫法
// （shared/field-names.ts）说“会计期间：格式不对”，不漏英文、不出现“。；”。全部是虚构数据，只用内存库
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { newSettings } from './finance-fixture.js';

const cases: [string, string][] = [
  ['/finance/reports/readiness?period=2026-13', '会计期间：格式不对'],
  ['/finance/monthly-report/detail?period=2026-01&metric=x', '统计项目：不在可选范围内'],
  ['/finance/monthly-report/detail?period=2026-1&metric=x', '会计期间：格式不对；统计项目：不在可选范围内'],
];

test('财务接口的输入不对：按财务的栏目叫法说哪一项、怎么不对，不漏英文、不出现“。；”', async () => {
  const s = new Store(':memory:');
  const h = await startHttp(s);
  try {
    newSettings(s);
    for (const [path, message] of cases) {
      const response = await h.get(path);
      assert.deepEqual([response.status, await response.json()], [400, { message }], path);
    }
  } finally {
    await h.close();
    s.close();
  }
});
