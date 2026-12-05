// 补税率时人填的税率（单张补、批量补）和往来条款同一份认法（modules/finance/server/parties/terms.ts 的 taxRateProblem），
// 经真接口核对报错和全站一个写法（server/http-errors.ts → userError）：超过 100% 说“税率超出范围”，写法不对说“无效”，
// 前面接上是哪一项（单张补是“明细第1项的税率”，批量补是“税率”）。
// 往来条款那一侧的收不收见 finance-tax-terms.test.ts。全部是虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { newSettings } from '../../../tests/finance/finance-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';

/** 认得出的税率过了校验，才轮到找事件（这里没有 1 号事件） */
const PASSED = { code: 'validation', message: '找不到这张单据的财务记录。' };
/** 税率、回答的状态，没过校验时说的原因（过了的是 null） */
const cases: [string, number, string | null][] = [
  ['100.5', 400, '税率超出范围'],
  ['999%', 400, '税率超出范围'],
  ['abc', 400, '无效'],
  ['1000', 400, '无效'],
  ['13.1234567', 400, '无效'],
  ['13%%', 400, '无效'],
  ['0.5', 404, null],
  ['13.123456%', 404, null],
];
/** 没过校验时的回答：哪一项接上原因 */
const said = (field: string, reason: string | null) => (reason === null ? PASSED : { message: field + '：' + reason });

test('补税率填的税率：超过 100% 报“税率超出范围”，写法不对报“无效”，认得出的照常往下办；单张和批量一样', async () => {
  const s = new Store(':memory:');
  const h = await startHttp(s);
  try {
    newSettings(s);
    for (const [rate, status, reason] of cases) {
      const single = await h.send(
        '/finance/events/1/resolve',
        { version: 1, requestId: 'single-' + rate, lines: [{ exact: '100', mode: '含税', rate }] },
        h.cookie,
      );
      assert.deepEqual([single.status, await single.json()], [status, said('明细第1项的税率', reason)], '单张补 ' + rate);
      const batch = await h.send(
        '/finance/tax-completion/batch',
        { requestId: 'batch-' + rate, items: [{ id: 1, version: 1 }], rate, mode: '含税' },
        h.cookie,
      );
      assert.deepEqual([batch.status, await batch.json()], [status, said('税率', reason)], '批量补 ' + rate);
    }
  } finally {
    await h.close();
    s.close();
  }
});
