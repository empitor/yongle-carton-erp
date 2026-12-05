import { registries } from '../../core/server/index.js';

/**
 * 财务事件明细子表 fin_event_lines 这一步的版本号。改号要动：这里、modules/core/schema/steps.ts、version.ts，
 * 样例 tests/fixtures/upgrade-samples/v<版本号>.json 改名，再重跑 npm run schema:dump、npm run docs:gen。
 */
export const EVENT_LINES_VERSION = 28;

/**
 * 第 28 步建的明细子表，照当时的样子固定下来（现行建表在 finance-ledger.ts，以后改了这里不跟着改，
 * 改表另加升级步骤；modules/finance/tests/finance-upgrade-frozen-ddl.test.ts 守着升级步骤不引现行建表）
 */
const v28EventLinesSql = `
CREATE TABLE fin_event_lines(
  event_id INTEGER NOT NULL REFERENCES fin_events(id),
  line_index INTEGER NOT NULL CHECK(line_index>=0),
  order_id INTEGER,
  order_line_id INTEGER,
  product_id INTEGER,
  purchase_line_id INTEGER,
  net_cents INTEGER,
  CHECK(purchase_line_id IS NULL OR (order_id IS NULL AND order_line_id IS NULL AND product_id IS NULL)),
  PRIMARY KEY(event_id,line_index)
) STRICT;
CREATE INDEX fin_event_lines_order ON fin_event_lines(order_id,event_id);
`;

registries.schemaDefinitions.register('财务', { steps: [
  {
    version: EVENT_LINES_VERSION,
    name: '财务事件加单据明细子表',
    // 建表、建索引，再从快照逐行回填：和 modules/finance/server/events/event-columns.ts 的 eventLines 同一个取法
    // （行号是 doc.lines 的下标，订单、订单明细、产品、采购明细照抄，金额取同一下标的 money.lines[i].net，没有是空）。
    // 启用前的 {}、doc.lines 不是数组的快照回填出来没有行。哪一行类型不对，STRICT 拒收，整个升级退回
    up: (db) =>
      db.exec(`${v28EventLinesSql}
        INSERT INTO fin_event_lines(event_id,line_index,order_id,order_line_id,product_id,purchase_line_id,net_cents)
        SELECT e.id,l.key,l.value->>'$.orderId',l.value->>'$.orderLineId',l.value->>'$.productId',l.value->>'$.purchaseLineId',
          json_extract(e.snapshot,'$.money.lines['||l.key||'].net')
        FROM fin_events e,json_each(e.snapshot,'$.doc.lines') l
        WHERE json_type(e.snapshot,'$.doc.lines')='array'
        ORDER BY e.id,l.key;`),
  },
] });
