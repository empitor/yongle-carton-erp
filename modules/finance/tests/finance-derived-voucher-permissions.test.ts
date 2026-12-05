// 来源生成的凭证（保证金、票据、压款利息、坏账、资产处置、费用、退货撤销恢复暂估）撤回和红冲要的权限：
// 来源详情给不给“撤回 / 红字冲销”和服务端拦不拦按同一个判断（modules/finance/shared/derived-vouchers.ts）。
// 出纳只有收付款权限，压款利息、保证金转抵这类要记账权限的不给按钮，点了也被拒。虚构数据，只用内存库。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Store, one } from '../../core/server/index.js';
import { rows } from '../../../tests/support/table-rows.js';
import type { FinancePermission } from '../../core/shared/index.js';
import { FinanceDerivedVouchers } from '../server/ledger/derived-vouchers.js';
import { derivedVoucherPermissions, isDerivedVoucherSource, type DerivedVoucherSource } from '../shared/derived-vouchers.js';
import { sourceVoucherAction } from '../web/source-voucher.js';
import { newSettings, rawObligation } from './finance-fixture.js';
import { pageActor } from '../../../tests/support/actor-fixture.js';

const cashier = pageActor({
  id: 'fictional-cashier',
  name: '虚构出纳',
  role: 'admin' as const,
  permissions: ['finance:view', 'finance:cash'],
});
const clerk = pageActor({
  id: 'fictional-clerk',
  name: '虚构会计',
  role: 'admin' as const,
  permissions: ['finance:view', 'finance:edit'],
});
const sources: DerivedVoucherSource[] = Object.keys(derivedVoucherPermissions).filter(isDerivedVoucherSource);
/** 这个账号有没有这个权限（给 sourceVoucherAction 的 has） */
const hasOf = (who: { permissions: readonly string[] }) => (p: FinancePermission) =>
  who.permissions.includes(p);
const holder = (permission: FinancePermission) => (permission === 'finance:cash' ? cashier : clerk);
const lacker = (permission: FinancePermission) => (permission === 'finance:cash' ? clerk : cashier);

/** 一张已记账、挂在来源功能名下的凭证头（来源记录本身不建：只看权限这一关） */
const detail = (module_source: string) => ({
  header: { status: 'posted', reversal_of: null, module_source },
  reversedBy: null,
  source: null,
});
/** 保证金下面挂的一张凭证：kind 是凭证来源的那笔记录（deposit_refund、deposit_apply） */
const depositDetail = (kind: string) => ({
  ...detail('deposit'),
  source: {
    module: 'deposit',
    id: 1,
    event: null,
    record: { kind, date: '2026-01-15', amount: 100 },
    obligation: null,
  },
});

test('来源详情：出纳看压款利息、坏账、资产处置、费用的已记账凭证不给红字冲销，保证金、票据给；会计反过来', () => {
  for (const source of sources) {
    const need = derivedVoucherPermissions[source];
    assert.equal(sourceVoucherAction(detail(source), hasOf(holder(need))), 'reverse', source);
    assert.equal(sourceVoucherAction(detail(source), hasOf(lacker(need))), null, source);
  }
  assert.equal(sourceVoucherAction(detail('interest'), hasOf(cashier)), null);
  // 不是来源功能生成的凭证（手工、单据生成）不在来源页面撤
  assert.equal(sourceVoucherAction(detail('cash'), () => true), null);
});

test('服务端：撤回来源凭证按同一张表要权限，缺权限的回 403，有权限的过了权限这一关', () => {
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const insert = s.db.prepare(
      `INSERT INTO fin_vouchers(number,date,period,description,attachment_count,status,maker_id,maker_name,
        created_at,module_source,module_id) VALUES(?,'2026-01-15','2026-01','虚构',0,'draft','m','虚构',?,?,1)`,
    );
    const derived = new FinanceDerivedVouchers(s);
    sources.forEach((source, i) => {
      const key = Number(insert.run(900 + i, '2026-01-15T00:00:00.000Z', source).lastInsertRowid);
      const raw = { version: 1, requestId: 'w-' + source, reason: '虚构' };
      const need = derivedVoucherPermissions[source];
      assert.throws(() => derived.withdraw(lacker(need), key, raw), { status: 403 }, source);
      try {
        derived.withdraw(holder(need), key, { ...raw, requestId: 'ok-' + source });
      } catch (e) {
        // 来源记录没建，后面会被别的原因拦下，只要不是权限
        assert.ok(!(e instanceof Error && 'status' in e && e.status === 403), source);
      }
    });
  } finally {
    s.close();
  }
});

test('保证金转抵货款的凭证也挂在保证金上，但撤回、红冲和生成时一样要记账权限：出纳不给也被拒，会计能撤', () => {
  // 前端：凭证来源的 record.kind 写明是转抵（voucher-read.ts 的 financeRecordSql）
  const applied = depositDetail('deposit_apply');
  assert.equal(sourceVoucherAction(applied, hasOf(cashier)), null);
  assert.equal(sourceVoucherAction(applied, hasOf(clerk)), 'reverse');
  const refunded = depositDetail('deposit_refund');
  assert.equal(sourceVoucherAction(refunded, hasOf(cashier)), 'reverse');
  assert.equal(sourceVoucherAction(refunded, hasOf(clerk)), null);
  // 服务端：同一张转抵凭证，出纳撤回回 403，会计撤回成功
  const s = new Store(':memory:');
  try {
    newSettings(s);
    const voucher = (number: number) =>
      Number(
        s.db
          .prepare(
            `INSERT INTO fin_vouchers(number,date,period,description,attachment_count,status,maker_id,maker_name,
              created_at,module_source,module_id) VALUES(?,'2026-01-15','2026-01','虚构',0,'draft','m','虚构',
              '2026-01-15T00:00:00.000Z','deposit',1)`,
          )
          .run(number).lastInsertRowid,
      );
    const own = voucher(901);
    s.db
      .prepare(
        `INSERT INTO fin_deposits(id,kind,party_kind,party_id,party_name,date,amount_cents,description,voucher_id)
          VALUES(1,'received','customer','1','虚构客户','2026-01-10',1000,'虚构保证金',?)`,
      )
      .run(own);
    const apply = voucher(902);
    s.db
      .prepare(
        `INSERT INTO fin_deposit_actions(deposit_id,kind,date,amount_cents,obligation_id,voucher_id)
          VALUES(1,'apply','2026-01-15',100,?,?)`,
      )
      .run(rawObligation(s, 1000, '2026-01-12'), apply);
    const derived = new FinanceDerivedVouchers(s);
    const raw = { version: 1, requestId: 'w-apply', reason: '虚构' };
    assert.throws(() => derived.withdraw(cashier, apply, raw), { status: 403 });
    derived.withdraw(clerk, apply, { ...raw, requestId: 'ok-apply' });
    assert.equal(
      one(s.db, rows.fin_vouchers, 'SELECT * FROM fin_vouchers WHERE id=?', apply)?.status,
      'void',
      '会计撤回了转抵凭证',
    );
  } finally {
    s.close();
  }
});
