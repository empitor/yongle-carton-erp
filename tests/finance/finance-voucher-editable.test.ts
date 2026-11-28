// 凭证详情上出不出“编辑”（src/finance/ledger/VoucherPanel.tsx 的 voucherEditable）：只有自己手工建、还没提交的能改；
// 红字凭证的分录按原凭证固定（服务端拒“红冲分录按原凭证固定”），未提交的红字凭证也不出“编辑”。纯函数，虚构数据。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { voucherEditable } from '../../src/finance/ledger/VoucherPanel.js';

const manual = { status: 'draft', module_source: null, event_id: null, reversal_of: null };

test('凭证“编辑”：手工建、未提交、有编辑权限才出；红字凭证、别的功能生成的、提交过的都不出', () => {
  assert.equal(voucherEditable(manual, true), true);
  assert.equal(voucherEditable(manual, false), false);
  assert.equal(voucherEditable({ ...manual, reversal_of: 7 }, true), false, '未提交的红字凭证');
  assert.equal(voucherEditable({ ...manual, module_source: 'cash' }, true), false, '收付款生成的');
  assert.equal(voucherEditable({ ...manual, event_id: 3 }, true), false, '业务单据生成的');
  for (const status of ['pending', 'approved', 'posted', 'void']) assert.equal(voucherEditable({ ...manual, status }, true), false, status);
});
