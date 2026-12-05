// 财务前端接服务端新给的字段：往来详情的税率（tax_rate_text）、发票关联单据没单号那行的叫法（kind、record_kind）、
// 应付往来详情给不给“红字冲销恢复暂估”（凭证 source.record.kind）、三种采购退货凭证的来源叫法、
// 业务单据详情的“核对无误，转主营业务成本”（给哪几条、日期默认哪天、窗口没读到预览前不能提交）。纯函数和渲染成 HTML，虚构数据。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../shared/page-routes.js';
import { restoreToReverse, restoreVoucherToRead, taxRateText } from '../web/parties/ObligationPanel.js';
import { linkSource } from '../web/cash/InvoicePanel.js';
import { voucherSourceText } from '../web/labels.js';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { redWaiverActions } from '../web/ledger/EventPanel.js';
import { handledText } from '../web/ledger/VoucherPanel.js';
import RedWaiverDialog, { redWaiverDate } from '../web/ledger/RedWaiverDialog.js';

test('往来详情税率：待补的写“待补税率”，明确的写来源单据各行税率，没有来源单据的照旧写“已明确”', () => {
  assert.equal(taxRateText({ tax_status: 'pending', tax_rate_text: null }), '待补税率');
  assert.equal(taxRateText({ tax_status: 'resolved', tax_rate_text: '13%、6%' }), '13%、6%');
  assert.equal(taxRateText({ tax_status: 'resolved', tax_rate_text: '无税' }), '无税');
  assert.equal(taxRateText({ tax_status: 'resolved', tax_rate_text: null }), '已明确');
});

test('发票关联单据：没单号的分清期初往来、压款利息、手工应付，金额用往来金额；有单号写单号', () => {
  const link = { source_number: null, record_kind: null, kind: 'payable', date: '2026-01-31', obligation_amount: 250000 } as const;
  assert.equal(linkSource(link), '手工应付 01-31 2,500.00');
  assert.equal(linkSource({ ...link, kind: 'receivable' }), '手工应收 01-31 2,500.00');
  assert.equal(linkSource({ ...link, record_kind: 'opening' }), '期初往来 01-31 2,500.00');
  assert.equal(linkSource({ ...link, record_kind: 'interest' }), '压款利息 01-31 2,500.00');
  assert.equal(linkSource({ ...link, source_number: 'DH-001' }), 'DH-001');
});

const voucher = (status: string, kind: string | null) => ({
  header: { status },
  source: { module: 'purchase_return', id: 1, event: null, record: { kind, date: '2026-03-05', amount: 12000 }, obligation: null },
});

test('应付往来详情的“红字冲销恢复暂估”：只给已记账的退货撤销恢复暂估凭证', () => {
  assert.equal(restoreToReverse(voucher('posted', 'return_restore')), true);
  assert.equal(restoreToReverse(voucher('approved', 'return_restore')), false, '没记账的服务端不让红冲，也不给撤回');
  assert.equal(restoreToReverse(voucher('posted', 'return_reduce')), false, '退货冲暂估不给');
  assert.equal(restoreToReverse(voucher('posted', null)), false, '认不出的不给');
  assert.equal(restoreToReverse(null), false);
});

test('“红字冲销恢复暂估”只给有财务编辑权限的：出纳、只读账号不读暂估凭证、不给按钮；应收不读', () => {
  const row = { estimate_voucher_id: 7 };
  assert.equal(restoreVoucherToRead('payable', row, true), 7);
  assert.equal(restoreVoucherToRead('payable', row, false), null, '出纳只有 finance:cash，红冲会被 403');
  assert.equal(restoreVoucherToRead('receivable', row, true), null);
});

test('凭证来源：三种采购退货凭证按服务端给的种类写全称，认不出的写泛称“采购退货暂估”，不叫成冲暂估', () => {
  const source = (kind: string | null) =>
    voucherSourceText({ module: 'purchase_return', id: 1, record: kind ? { kind, date: '2026-03-05', amount: 12000 } : null });
  assert.equal(source('return_reduce'), '退货冲暂估 03-05 120.00');
  assert.equal(source('return_restore'), '退货撤销恢复暂估 03-05 120.00');
  assert.equal(source('return_restore_undo'), '撤销恢复暂估 03-05 120.00');
  assert.equal(source(null), '采购退货暂估');
});

test('凭证详情“到哪里处理”：退货撤销恢复暂估指到那笔应付详情“更多”里红冲，退货冲暂估等别的来源照旧按来源模块', () => {
  const head = { module_source: 'purchase_return', event_id: null };
  const of = (kind: string) => ({ ...voucher('posted', kind), header: head });
  assert.equal(
    handledText(of('return_restore'), '退货撤销恢复暂估 03-05 120.00'),
    '这张是 退货撤销恢复暂估 03-05 120.00 生成的，要到“应收应付 → 欠款明细”打开这笔应付，在“更多”里点“红字冲销恢复暂估”。',
  );
  assert.equal(handledText(of('return_reduce'), '退货冲暂估 03-05 120.00'), '这张是 退货冲暂估 03-05 120.00 生成的，要到“生成它的那一页”里处理。');
  assert.equal(
    handledText({ header: { module_source: 'cash', event_id: null }, source: null }, null),
    '这张是 别的财务功能 生成的，要到“资金发票 → 收付款”里处理。',
  );
  assert.equal(
    handledText({ header: { module_source: null, event_id: 3 }, source: null }, '到货 DH-001'),
    '这张是 到货 DH-001 生成的，要到“凭证账簿 → 业务单据”里处理。',
  );
});

/** 列表一行的转成本信号：没撤销、没记过账的应付是 null；held 是还留着等红票的金额，voucher 是转成本凭证的状态 */
const waiverRow = (held: number | null, voucher: string | null = null) => ({
  red_waiver: held === null ? null : { held_cents: held, voucher_id: voucher ? 9 : null, voucher_status: voucher },
});

test('“核对无误，转主营业务成本”只给还留着等红票的钱的到货：没到过票撤销的（等红票 0）、没撤销的不给', () => {
  assert.deepEqual(redWaiverActions(waiverRow(6600)), { waive: true, withdraw: false });
  assert.deepEqual(redWaiverActions(waiverRow(0)), { waive: false, withdraw: false }, '已更正但没有等红票的钱');
  assert.deepEqual(redWaiverActions(waiverRow(null)), { waive: false, withdraw: false });
});

test('转成本和撤回按列表带的转成本凭证给：转了没记账只给撤回，记了账两个都不给', () => {
  assert.deepEqual(redWaiverActions(waiverRow(6600, 'draft')), { waive: false, withdraw: true });
  assert.deepEqual(redWaiverActions(waiverRow(6600, 'approved')), { waive: false, withdraw: true });
  assert.deepEqual(redWaiverActions(waiverRow(0, 'posted')), { waive: false, withdraw: false });
});

test('转成本日期默认今天；今天早于到货撤销那个月（最早能填的日子）就用那天', () => {
  assert.equal(redWaiverDate(null, '2026-05-06'), '2026-05-06');
  assert.equal(redWaiverDate('2026-04-01', '2026-05-06'), '2026-05-06');
  assert.equal(redWaiverDate('2026-06-01', '2026-05-06'), '2026-06-01');
});

test('转成本窗口：预览还没读到时写“正在读取”，“确认转成本”不能点', () => {
  const html = renderToStaticMarkup(
    h(RedWaiverDialog, { eventId: 2, title: '到货 DH-001', close: () => {}, done: () => {} }),
  );
  assert.match(html, /核对无误，转主营业务成本/);
  assert.match(html, /正在读取要转的金额/);
  assert.match(html, /<button type="submit"[^>]*disabled[^>]*>确认转成本<\/button>/);
});
