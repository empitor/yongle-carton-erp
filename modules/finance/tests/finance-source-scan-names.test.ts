// 补扫自检（modules/finance/server/events/source-scan-check.ts 的 sourceScanCheck）给人看的说法：对不上的单据已从库里没了、
// 财务也没记下单号时，写种类叫法加“（单号未记）”，不露“种类:编号”这种内部写法。内存库、虚构数据。
import '../../flow/server/index.js';
import '../server/index.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store } from '../../core/server/index.js';
import { dropFlowDocument } from '../../flow/tests/flow-changes-fixture.js';
import { FinanceEvents } from '../server/events/events.js';
import { scanSources } from '../server/events/source-scan.js';
import { sourceScanCheck } from '../server/events/source-scan-check.js';
import { deliveryDoc, maker, newSettings, physical } from './finance-fixture.js';

test('对不上的单据已删、财务没记单号：说“送货单（单号未记）”，不露种类和编号', (t) => {
  const s = new Store(':memory:');
  try {
    newSettings(s, '2026-01');
    physical(s, 1, 'delivery', '2026-01-10', deliveryDoc('1'));
    new FinanceEvents(s).sync(maker);
    assert.deepEqual(scanSources(s.db).unseen, [], '补扫完都看过了');
    s.db.prepare('UPDATE fin_events SET source_number=NULL').run();
    // 测试口子：拿掉单据的改动记号触发器，这以后删的单据记不上
    for (const op of ['I', 'U', 'D']) s.db.exec('DROP TRIGGER temp.trail_flow_documents_' + op);
    dropFlowDocument(s, 1);
    const logged = t.mock.method(console, 'error', () => {});
    assert.deepEqual(sourceScanCheck(s.db), ['送货单（单号未记）']);
    assert.equal(logged.mock.callCount(), 1);
  } finally {
    s.close();
  }
});
