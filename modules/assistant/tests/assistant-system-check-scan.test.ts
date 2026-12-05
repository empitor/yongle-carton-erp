// 体检（tools/system.ts 的 system.check）带上财务补扫对照的自检：只对照改过的和全量对照对得上不报；
// 改动漏记了（测试里拿掉单据的改动记号触发器）就报出是哪张单据，再体检对得上。内存库、虚构数据。
import test from 'node:test';
import assert from 'node:assert/strict';
import { systemDeps } from '../../../tests/support/assistant-fixture.js';
import { systemCheck } from '../server/tools/system.js';
import { clerk, flowFixture } from '../../../tests/support/flow-fixture.js';
import { orderedPurchase } from '../../../tests/support/receive-fixture.js';

test('体检核对财务补扫：改动漏记了报出单号，之后改回全量对照、再体检不报', (t) => {
  const f = flowFixture(clerk);
  try {
    const p = orderedPurchase(f, clerk);
    p.receive('400', '虚构送货单-一');
    const deps = systemDeps(f.store);
    assert.equal(systemCheck(deps).healthy, true, '对得上不报');
    // 测试口子：拿掉单据的改动记号触发器，这以后写的单据记不上
    for (const op of ['I', 'U', 'D']) f.store.db.exec('DROP TRIGGER temp.trail_flow_documents_' + op);
    const { arrival } = p.receive('100', '虚构送货单-二');
    const logged = t.mock.method(console, 'error', () => {});
    const check = systemCheck(deps);
    assert.equal(check.healthy, false);
    assert.deepEqual(check.problems, ['财务同步单据只对照改过的和全量对照对不上（已改回全量对照）：' + arrival.number]);
    assert.equal(logged.mock.callCount(), 1);
    assert.equal(systemCheck(deps).healthy, true, '改回全量对照以后对得上');
  } finally {
    f.store.close();
  }
});
