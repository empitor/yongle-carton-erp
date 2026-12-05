// 发票状态变更、坏账处理方式、员工借还款类型三个下拉的取值和服务端校验同一份清单（shared 里的），
// 每个取值都有叫法；清单改了下拉跟着变，不会出现能选却被服务端拒、或服务端认却选不到的。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { invoiceStatusChanges } from '../shared/finance-bodies-cash.js';
import { badDebtChoices } from '../shared/finance-bodies-parties.js';
import { advanceKinds } from '../shared/finance-bodies-costs.js';
import { invoiceStatusOptions } from '../web/cash/InvoicePanel.js';
import { badDebtOptions } from '../web/parties/ObligationDialogs.js';
import { advanceOptions } from '../web/costs/ExpenseDialogs.js';

test('三个下拉的取值按 shared 清单的顺序一个不差，叫法都不空', () => {
  const cases = [
    ['发票状态', invoiceStatusOptions, invoiceStatusChanges],
    ['坏账方式', badDebtOptions, badDebtChoices],
    ['借还款类型', advanceOptions, advanceKinds],
  ] as const;
  for (const [what, options, values] of cases) {
    assert.deepEqual(
      options.map(([value]) => value),
      [...values],
      what,
    );
    for (const [value, name] of options) assert.ok(name.trim(), what + ' ' + value);
  }
});
