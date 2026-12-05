// 单据更正接财务的属性测试（fast-check）：财务从 2026-10 启用，任意一串送货、到货的登记、更正数量、撤销，
// 财务隔几步才补扫、生成凭证、红字冲销并重做“有差异”的那些。每次财务处理完：应收等于有效送货的金额之和、
// 应付等于有效到货的金额之和，凭证都借贷平衡，没有“有差异”的事件，结账检查的“业务单据”一步放行。
// 被拒的业务操作只许是该拒的原因（超订单、库存不够扣回、没改）。内存库、虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { AppError } from '../../modules/core/server/index.js';
import { flowFinance } from '../finance/finance-flow-fixture.js';
import { postDrafts, subledger, unbalancedVouchers } from '../finance/finance-fixture.js';
import { quantityUnits } from '../../modules/core/shared/index.js';
import { effectiveIds } from './property-corrections-fixture.js';

type Finance = Awaited<ReturnType<typeof flowFinance>>;
/** 业务操作允许的拒绝：送货超订单剩余、撤销时库存不够扣回、更正成和原单一样（送货说“一样”，到货说“无需提交”） */
const REFUSABLE = /超过订单剩余数量|库存不足|一样|无需提交/;
/** 更正成的数量：在 1..max-1 里挑，碰上原数量就换成 max（一定和原数量不同） */
const other = (original: number, picked: number, max: number) => (picked === original ? max : picked);

const opArb = fc.oneof(
  { arbitrary: fc.record({ t: fc.constant('ship' as const), q: fc.integer({ min: 1, max: 40 }) }), weight: 3 },
  fc.record({ t: fc.constant('fixShip' as const), doc: fc.nat(), q: fc.integer({ min: 1, max: 60 }) }),
  fc.record({ t: fc.constant('undoShip' as const), doc: fc.nat() }),
  { arbitrary: fc.record({ t: fc.constant('receive' as const), q: fc.integer({ min: 1, max: 300 }) }), weight: 2 },
  fc.record({ t: fc.constant('fixReceive' as const), doc: fc.nat(), q: fc.integer({ min: 1, max: 300 }) }),
  fc.record({ t: fc.constant('undoReceive' as const), doc: fc.nat() }),
  fc.record({ t: fc.constant('settle' as const) }),
);
type Op = typeof opArb extends fc.Arbitrary<infer T> ? T : never;

/** 业务操作：被拒的只许是 REFUSABLE 里的说法 */
function attempt(work: () => unknown) {
  try {
    work();
  } catch (e) {
    if (!(e instanceof AppError && REFUSABLE.test(e.message))) throw e;
  }
}

/** 挑第 n 张有效的这种单据；一张都没有是 null */
function pick(t: Finance, kind: 'arrival' | 'delivery', n: number) {
  const ids = effectiveIds(t.f.store, kind);
  return ids.length ? ids[n % ids.length] : null;
}

let reference = 0;
function step(t: Finance, op: Op) {
  if (op.t === 'settle') return settle(t);
  if (op.t === 'ship') return attempt(() => t.deliver(String(op.q)));
  if (op.t === 'receive') return attempt(() => t.receive(String(op.q), '虚构到货-' + ++reference));
  const id = pick(t, op.t === 'fixShip' || op.t === 'undoShip' ? 'delivery' : 'arrival', op.doc);
  if (id === null) return;
  if (op.t === 'fixShip') return attempt(() => t.correct(id, { lines: [{ index: 0, quantity: String(op.q) }] }));
  if (op.t === 'fixReceive') return attempt(() => t.correctArrival(id, String(op.q)));
  return attempt(() => t.reverse(id));
}

/** 财务处理一遍：补扫，红字冲销并重做“有差异”的，给“待生成凭证”的生成凭证，全部记账；直到没有要处理的 */
function settle(t: Finance) {
  for (let round = 0; round < 10; round++) {
    t.sync();
    const pending = t.f.store.db
      .prepare("SELECT DISTINCT status,source_kind,source_id FROM fin_events WHERE status IN ('difference','ready') ORDER BY id")
      .all();
    if (!pending.length) return;
    for (const e of pending) {
      if (e.status === 'difference') t.correctAll(Number(e.source_id), String(e.source_kind));
      else t.book(Number(e.source_id));
    }
    postDrafts(t.f.store);
  }
  assert.fail('财务处理十轮还没处理完');
}

/** 有效的这种单据按金额合计（分） */
function effectiveCents(t: Finance, kind: 'arrival' | 'delivery') {
  let cents = 0;
  for (const id of effectiveIds(t.f.store, kind)) {
    const doc = t.f.flow.get(id);
    if (doc.kind === 'delivery') for (const l of doc.lines) cents += Math.round(Number(l.amountExact) * 100);
    else if (doc.kind === 'arrival') for (const l of doc.lines) cents += Math.round(Number(l.amount) * 100);
  }
  return cents;
}

/** 财务处理完以后：应收、应付和有效单据对得上，账平，没有差异，结账放行 */
function assertBooks(t: Finance) {
  assert.equal(subledger(t.f.store, 'receivable'), effectiveCents(t, 'delivery'), '应收等于有效送货的金额之和');
  assert.equal(subledger(t.f.store, 'payable'), effectiveCents(t, 'arrival'), '应付等于有效到货的金额之和');
  assert.equal(unbalancedVouchers(t.f.store), 0, '凭证都借贷平衡');
  assert.equal(t.differences(), 0, '没有“有差异”的事件');
  assert.equal(t.closingOk(), true, '结账检查的业务单据一步放行');
  const shipped = effectiveIds(t.f.store, 'delivery').reduce((sum, id) => {
    const doc = t.f.flow.get(id);
    return sum + (doc.kind === 'delivery' ? doc.lines.reduce((n, l) => n + quantityUnits(l.quantity), 0) : 0);
  }, 0);
  assert.ok(shipped <= quantityUnits('100'), '有效送货不超过订单数量');
}

test('送货、到货任意登记、更正、撤销，财务隔几步处理一次：处理完应收应付等于有效单据之和、账平、没有差异、结账放行', async () => {
  await fc.assert(
    fc.asyncProperty(fc.array(opArb, { minLength: 3, maxLength: 7 }), async (ops) => {
      const t = await flowFinance();
      try {
        for (const op of ops) step(t, op);
        settle(t);
        assertBooks(t);
      } finally {
        t.f.store.close();
      }
    }),
    { numRuns: 3 },
  );
});

test('入过账的送货和到货先更正再撤销替代单：每次处理完应收应付回到有效单据之和，最后都是 0', async () => {
  await fc.assert(
    fc.asyncProperty(fc.integer({ min: 1, max: 39 }), fc.integer({ min: 1, max: 39 }), fc.integer({ min: 1, max: 299 }), fc.integer({ min: 1, max: 299 }), async (ship, picked, receive, pickedArrival) => {
      // 更正数量一定和原登记不同：这一条测的是更正办成以后的账，不测“没改被拒”
      const fix = other(ship, picked, 40),
        fixed = other(receive, pickedArrival, 300);
      const t = await flowFinance();
      try {
        const d = t.deliver(String(ship)),
          a = t.receive(String(receive), '虚构到货-甲');
        settle(t);
        assertBooks(t);
        t.correct(d.id, { lines: [{ index: 0, quantity: String(fix) }] });
        t.correctArrival(a.id, String(fixed));
        settle(t);
        assertBooks(t);
        for (const kind of ['delivery', 'arrival'] as const) for (const id of effectiveIds(t.f.store, kind)) t.reverse(id);
        settle(t);
        assertBooks(t);
        assert.deepEqual([subledger(t.f.store, 'receivable'), subledger(t.f.store, 'payable')], [0, 0]);
      } finally {
        t.f.store.close();
      }
    }),
    { numRuns: 3, examples: [[2, 1, 8, 8]] },
  );
});
