// 已知问题第 3 条续：单据页、到货送货页的列表（GET /flow）碰上内容读不出来的单据（含出库时间写坏、换算不出日期的送货单），
// 略过那张、待记一条出错记录，别的照常列；按页取的（单据页 SQL 取页、到货送货页“已归档”档）总数扣掉它、这一页不少一张。
// 单张（/flow/:id）照常报错。跳过的界限见 modules/core/server/diagnostics/stored-data.ts 开头。内存库、虚构数据。
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { storedData } from '../../core/server/index.js';
import { flowEntity } from '../shared/index.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { startHttp } from '../../../tests/support/http-fixture.js';
import { flowChanges } from './flow-changes-fixture.js';

const listed = z.array(z.object({ id: z.number() }));
const paged = z.object({ rows: listed, filteredRecords: z.number(), totalRecords: z.number() });

async function scene(t: TestContext) {
  t.mock.method(console, 'error', () => {});
  const f = flowFixture(),
    changes = flowChanges(f.store, clerk),
    h = await startHttp(f.store);
  t.after(async () => {
    await h.close();
    f.store.close();
  });
  const get = async (path: string) => {
    const r = await h.get(path);
    assert.equal(r.status, 200, path);
    const body: unknown = await r.json();
    return body;
  };
  /** 略过以后还没记进出错记录的那几句（记过的下次不再给） */
  const skipped = () => {
    const got: string[] = [];
    storedData.recordSkips(f.store.db, { record: (e) => void got.push(e.message) }, { account: null, operation: '测试' });
    return got;
  };
  /** 一张已出库的送货单（单号 number），可以归档 */
  const delivery = (number: string, archived = false) => {
    const id = changes.confirmed('delivery', '2026-10-01', {
      plannedDate: '2026-10-01', customerId: f.customer.id,
      lines: [{ orderId: 1, orderLineId: 1, stockId: f.finished.id, quantity: '1' }],
      shippedAt: '2026-10-01T04:00:00.000Z',
    }, { number });
    if (archived) f.store.markArchived(flowEntity('delivery'), id, clerk.id);
    return id;
  };
  return { f, changes, h, get, skipped, delivery };
}

test('单据页按页取：这一页的一张生产任务读不出来，不列它、这一页也不少一张，总数扣掉它；单张照常报错', async (t) => {
  const s = await scene(t);
  for (let i = 0; i < 3; i++)
    s.changes.confirmed('task', '2026-10-0' + (i + 1), {
      plannedDate: '2026-11-01', productId: s.f.product.id, productName: s.f.product.name, quantity: '100', notes: '',
    }, { number: 'SC-虚构-' + i });
  const path = '/flow?kind=task&withMetrics=1&page=1&pageSize=2';
  const before = paged.parse(await s.get(path)),
    all = listed.parse(await s.get('/flow?kind=task')).map((d) => d.id),
    bad = before.rows[0].id;
  assert.deepEqual([before.rows.length, before.filteredRecords, before.totalRecords], [2, 3, 3]);
  s.changes.tamper('flow_documents', bad, '$.bogus', 1);
  // 头一回组装时才碰上它，按新名单整页重查（core 的 storedData.readablePage）；再来一回在 SQL 里就排除了：两回一样
  for (const time of ['头一回', '再来一回']) {
    const after = paged.parse(await s.get(path));
    assert.deepEqual(
      [after.rows.map((d) => d.id), after.filteredRecords, after.totalRecords],
      [all.filter((id) => id !== bad), 2, 2],
      time,
    );
  }
  const logged = s.skipped();
  assert.equal(logged.length, 1);
  assert.ok(logged[0].startsWith('生产任务 SC-虚构-2 的内容'), logged[0]);
  assert.equal((await s.h.get('/flow/' + bad)).status, 500);
});

test('到货送货页没归档的一档：一张送货单出库时间写坏、换算不出日期，列表照常出来，只列正常的那张', async (t) => {
  const s = await scene(t);
  const good = s.delivery('SH-虚构-好'),
    bad = s.delivery('SH-虚构-坏');
  s.changes.tamper('flow_documents', bad, '$.shippedAt', '虚构的坏时间');
  assert.deepEqual(listed.parse(await s.get('/flow?kind=delivery&rules=warehouse')).map((d) => d.id), [good]);
  const page = paged.parse(await s.get('/flow?kind=delivery&rules=warehouse&withMetrics=1&page=1&pageSize=10'));
  assert.deepEqual([page.rows.map((d) => d.id), page.filteredRecords, page.totalRecords], [[good], 1, 1]);
  const logged = s.skipped();
  assert.equal(logged.length, 1);
  assert.ok(logged[0].startsWith('送货单 SH-虚构-坏 的内容'), logged[0]);
  assert.equal((await s.h.get('/flow/' + bad)).status, 500);
});

test('到货送货页“已归档”档：出库时间写坏（换算不出日期的文字、不是文字）的不列，总数扣掉，这一页不少一张；按往来单位筛也一样', async (t) => {
  const s = await scene(t);
  const good = ['甲', '乙', '丙'].map((n) => s.delivery('SH-虚构-' + n, true)),
    badText = s.delivery('SH-虚构-坏文字', true),
    badNumber = s.delivery('SH-虚构-坏数', true);
  s.changes.tamper('flow_documents', badText, '$.shippedAt', '虚构的坏时间');
  s.changes.tamper('flow_documents', badNumber, '$.shippedAt', 12345);
  const path = '/flow?kind=delivery&rules=warehouse&archived=1&withMetrics=1&pageSize=2&page=';
  for (const party of ['', '&party=c' + s.f.customer.id]) {
    const first = paged.parse(await s.get(path + 1 + party)),
      second = paged.parse(await s.get(path + 2 + party));
    assert.deepEqual([first.rows.length, first.filteredRecords, first.totalRecords], [2, 3, 3], party);
    assert.deepEqual([...first.rows, ...second.rows].map((d) => d.id).sort(), [...good].sort(), party);
  }
  assert.deepEqual(s.skipped().map((m) => m.split(' 的内容')[0]).sort(), ['送货单 SH-虚构-坏数', '送货单 SH-虚构-坏文字']);
});
