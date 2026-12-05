// 财务年末这一组（自己一组，全新实例）：财务启用在上一年 12 月（不随跑的日期变，每次都走得到 12 月的年度结转），
// 从凭证页新建两张凭证、点“提交 / 审核 / 记账本页”；开蓝票关联手工应收并确认，再开红票冲它、在“确认红字发票”窗确认，
// 红票成“红字已确认”、销项税额科目不留余额；然后在结账页计提、计算成本、结转损益、结转年度利润、结账：本年利润结平、利润分配接住全年利润、
// 下一年 1 月能记账。准备数据（启用、资金账户、手工应收）走接口，要测的步骤点页面。全部虚构数据。
import { businessDay, call, checkConsole, fail, go, login, ok, openChrome } from './lib.mjs';
import { financeKit, shotsDir as out } from './finance-kit.mjs';

const { context, page, consoleErrors } = await openChrome({ width: 1440, height: 900 });
await login(page);
const { dlg, text, combo, save, confirmDialog } = financeKit(page);
/** 上一年 12 月和下一年 1 月 */
const year = Number(businessDay().slice(0, 4)) - 1;
const period = year + '-12',
  next = year + 1 + '-01';
const log = (...a) => console.log(...a);
let n = 700;
const shot = async (label) => {
  await page.waitForTimeout(300);
  const errs = await page.locator('main .form-message.tone-danger, .detail-panel .form-message.tone-danger').allInnerTexts();
  await page.screenshot({ path: `${out}/${++n}-${label}.png` });
  log(`[${n}] ${label}`, errs.length ? 'ERR: ' + errs.join(' | ').slice(0, 260) : 'ok');
};
const fin = (method, path, body) =>
  call(page, method, '/finance' + path, method === 'GET' ? undefined : { requestId: crypto.randomUUID(), ...body });
const must = async (what, promise) => {
  const value = await promise;
  if (value?.error) throw new Error(what + '失败：' + value.error);
  return value;
};
/** 某科目 period 月的期末余额（分，借方为正；试算平衡表随时算） */
const ending = async (code, month = period) =>
  ((await fin('GET', '/reports/trial?period=' + month)).rows || [])
    .filter((r) => String(r.account_code) === code)
    .reduce((sum, r) => sum + Number(r.ending), 0);
/** 页面上的月份选到 period（凭证、报表、结账都按它） */
const choosePeriod = async (month = period) => {
  await page.getByLabel('月份').first().fill(month);
  await page.waitForTimeout(400);
};

// A 准备：启用在上一年 12 月（期初银行存款 1 万对实收资本）、建资金账户、关审核分离、税率填 0、一笔 113 元的手工应收
let customerName = '';
{
  const settings = await must('读财务设置', fin('GET', '/settings'));
  await must(
    '启用财务',
    fin('POST', '/opening/enable', {
      period,
      taxpayer: 'general',
      version: settings.version,
      rows: [
        { accountCode: '1002', debit: 1000000, credit: 0, yearDebit: 0, yearCredit: 0 },
        { accountCode: '3001', debit: 0, credit: 1000000, yearDebit: 0, yearCredit: 0 },
      ],
    }),
  );
  await must('建资金账户', fin('PUT', '/cash/accounts', { name: '虚构基本户', kind: 'bank', accountCode: '1002' }));
  const enabled = await fin('GET', '/settings');
  // 附加税、所得税率填 0（暂不计提），计提税费照常走一遍
  await must(
    '关审核分离、填税率',
    fin('PUT', '/settings', {
      version: enabled.version,
      requireSeparateApprover: false,
      taxRates: { smallVat: null, urban: 0, education: 0, localEducation: 0, income: 0 },
    }),
  );
  const customers = await call(page, 'GET', '/customers?pageSize=5');
  const customer = Array.isArray(customers) ? customers[0] : null;
  if (!customer) throw new Error('虚构数据里没有客户');
  customerName = customer.name;
  await must(
    '建手工应收',
    fin('POST', '/obligations', {
      kind: 'receivable',
      partyId: Number(customer.id),
      date: period + '-10',
      dueDate: period + '-31',
      amount: 11300,
      description: '虚构年末货款',
      counterAccount: '5001',
    }),
  );
}

// B 凭证页：新建两张凭证（收入 1000、办公费 300），点提交、审核、记账本页
/** 新建一张两行的凭证：[科目, 借方, 贷方]，资金科目那行选第一项现金流量；保存成了返回 true */
const voucher = async (description, rows, date = period + '-20') => {
  await page.getByRole('button', { name: '新建凭证' }).click();
  await dlg().waitFor();
  await dlg().locator('label.field', { hasText: '日期' }).locator('input').fill(date);
  await text('摘要', description);
  for (const [i, [code, debit, credit]] of rows.entries()) {
    const account = dlg().getByRole('combobox', { name: '第 ' + (i + 1) + ' 行科目' });
    await account.click();
    await account.fill(code);
    await page.waitForTimeout(200);
    await account.press('ArrowDown');
    await account.press('Enter');
    if (debit) await dlg().getByLabel('第 ' + (i + 1) + ' 行借方').fill(debit);
    if (credit) await dlg().getByLabel('第 ' + (i + 1) + ' 行贷方').fill(credit);
    const flow = dlg().getByLabel('第 ' + (i + 1) + ' 行现金流量');
    if (await flow.count()) await flow.selectOption({ index: 1 });
  }
  await shot('voucher-' + description);
  const saved = await save('保存凭证');
  if (!saved) fail('凭证“' + description + '”没保存成');
  return saved;
};
await go(page, '#finance-ledger?tab=vouchers');
await choosePeriod();
await voucher('虚构年末销售', [['1002', '1000', ''], ['5001', '', '1000']]);
await voucher('虚构年末办公费', [['560201', '300', ''], ['1002', '', '300']]);
await shot('vouchers-draft');
for (const label of [/^提交本页/, /^审核本页/, /^记账本页/]) {
  const button = page.getByRole('button', { name: label });
  if (!(await button.count())) {
    fail('凭证页没有按钮 ' + String(label));
    continue;
  }
  await button.click();
  await confirmDialog();
}
await shot('vouchers-posted');
{
  const rows = (await fin('GET', `/vouchers?period=${period}&pageSize=50`)).rows || [];
  const notPosted = rows.filter((r) => r.status !== 'posted' && r.status !== 'void');
  if (notPosted.length) fail('凭证页点完记账本页还有没记账的：' + notPosted.map((r) => r.number + r.status).join('、'));
  else ok('凭证页提交、审核、记账 ' + rows.length + ' 张');
}

// C 蓝票关联手工应收并确认；红票冲它，在“确认红字发票”窗确认；有发票凭证的在凭证页记账
const panelButton = (name) => page.locator('.detail-panel').getByRole('button', { name, exact: true });
/** 新建一张销项发票：票号、金额（元，红票为负）、红票对应的蓝票编号 */
const invoice = async (number, net, tax, blue) => {
  await page.getByRole('button', { name: '新建发票' }).click();
  await dlg().waitFor();
  await text('票号', number);
  await dlg().locator('label.field', { hasText: '开票日期' }).locator('input').fill(period + '-25');
  await combo('往来单位', customerName);
  await text('不含税', net);
  await text('税率（%）', '13');
  await text('税额', tax);
  await text('价税合计', String(Number(net) + Number(tax)));
  if (blue) await text('红票对应的蓝票编号', blue);
  if (!(await save('保存发票'))) fail('发票 ' + number + ' 没保存成');
  await page.locator('.detail-panel').waitFor();
};
await go(page, '#finance-cash?tab=invoices');
await invoice('FICT-YEAR-BLUE', '100', '13');
const owed = ((await fin('GET', '/obligations?kind=receivable&pageSize=50')).rows || []).find((o) => o.description === '虚构年末货款');
if (!owed) fail('没找到手工应收“虚构年末货款”');
else {
  await panelButton('关联单据').click();
  await dlg().waitFor();
  await dlg().locator('label.field', { hasText: '对应的单据' }).locator('select').selectOption(String(owed.id));
  await save('保存');
  await panelButton('确认').click();
  await panelButton('确认').waitFor({ state: 'detached', timeout: 5000 }).catch(() => fail('蓝票点确认以后还是草稿'));
  await shot('invoice-blue-confirmed');
}
const blue = ((await fin('GET', '/invoices?direction=sale&pageSize=20')).rows || []).find((r) => r.number === 'FICT-YEAR-BLUE');
if (!blue || blue.status === 'draft') fail('蓝票没确认：' + JSON.stringify(blue ?? null).slice(0, 200));
await page.keyboard.press('Escape');
await invoice('FICT-YEAR-RED', '-100', '-13', String(blue?.id ?? ''));
await shot('invoice-red-draft');
await panelButton('确认').click();
await dlg().waitFor();
await shot('invoice-red-confirm-dialog');
await save('确认');
await shot('invoice-red-confirmed');
{
  const red = ((await fin('GET', '/invoices?direction=sale&pageSize=20')).rows || []).find((r) => r.number === 'FICT-YEAR-RED');
  if (!red || red.status === 'draft') fail('红票没确认：' + JSON.stringify(red ?? null).slice(0, 200));
  else ok('红票确认：' + red.status);
  const drafts = (await fin('GET', `/vouchers?period=${period}&status=draft&pageSize=50`)).rows || [];
  log('发票凭证（草稿）', drafts.map((r) => r.number + ' ' + r.description).join('、'));
}
// 发票凭证在凭证页点一遍记账
await go(page, '#finance-ledger?tab=vouchers');
await choosePeriod();
for (const label of [/^提交本页/, /^审核本页/, /^记账本页/]) {
  const button = page.getByRole('button', { name: label });
  if (await button.count()) {
    await button.click();
    await confirmDialog();
  }
}
{
  const tax = await ending('22210102');
  if (tax !== 0) fail('蓝票、红票确认以后销项税额科目留了余额：' + tax);
  else ok('蓝票红票确认以后销项税额科目没有余额');
}

// D 结账页：计提、计算成本、结转损益、结转年度利润、结账
const openClosing = async () => {
  await go(page, '#finance-reports?tab=closing');
  await choosePeriod();
  await page.locator('.fb-closing').first().waitFor();
};
const runJob = async (name) => {
  await openClosing();
  const button = page.locator('.fb-closing').getByRole('button', { name, exact: true });
  if (!(await button.count())) return log('  没有按钮', name);
  await button.click();
  await confirmDialog();
  const errors = await page.locator('main .form-message.tone-danger').allInnerTexts();
  if (errors.length) fail(name + '没成：' + errors.join('|').slice(0, 200));
  await go(page, '#finance-ledger?tab=vouchers');
  await choosePeriod();
  for (const label of [/^提交本页/, /^审核本页/, /^记账本页/]) {
    const step = page.getByRole('button', { name: label });
    if (await step.count()) {
      await step.click();
      await confirmDialog();
    }
  }
};
for (const name of ['计提折旧', '计提工资', '计提税费']) await runJob(name);
// 计算成本：结账页的链接落到成本页
await openClosing();
const costing = page.locator('.fb-closing').getByRole('link', { name: '计算成本', exact: true });
if (await costing.count()) {
  await costing.click();
  await choosePeriod();
  await page.getByRole('button', { name: /计算 .* 成本/ }).click();
  await dlg().waitFor();
  for (const input of await dlg().locator('input').all()) await input.fill('0');
  if (!(await save('计算'))) fail('costing err：计算成本没成');
}
await runJob('结转损益');
await shot('closing-profit');
/** 月末损益结转以后本年利润的余额（贷方为负）：年度结转要把它整笔转到利润分配 */
const yearProfit = await ending('3103');
if (!yearProfit) fail('月末损益结转以后本年利润是 0，年度结转没东西可转');
await runJob('结转年度利润');
await openClosing();
await shot('closing-ready');
const check = await fin('GET', '/closing?period=' + period);
const closeButton = page.locator('.fin-subform').getByRole('button', { name: '结账', exact: true });
if (!(await closeButton.isEnabled().catch(() => false)))
  fail('12 月结账按钮不能点：' + JSON.stringify((check.steps || []).filter((s) => !s.ok)));
else {
  await closeButton.click();
  await confirmDialog();
  await shot('closed');
  const record = (await fin('GET', '/closing?period=' + period)).record;
  if (record?.status !== 'closed') fail('点了结账，' + period + ' 还是 ' + record?.status);
  const [profitYear, distributed] = [await ending('3103'), await ending('3104')];
  if (profitYear !== 0) fail('年度结转以后本年利润没结平：' + profitYear);
  if (distributed !== yearProfit) fail('利润分配应接住全年利润 ' + yearProfit + '，实际 ' + distributed);
  else ok('12 月结转：本年利润结平，利润分配接住 ' + -yearProfit / 100 + ' 元');
  await go(page, '#finance-reports?tab=reports');
  await choosePeriod();
  await page.locator('main table').first().waitFor().catch(() => {});
  await shot('balance-sheet-december');
}

// E 下一年 1 月能记账：12 月已结账，凭证页切到 1 月新建一张
await go(page, '#finance-ledger?tab=vouchers');
await choosePeriod(next);
if (await voucher('虚构新年第一张', [['560201', '50', ''], ['1002', '', '50']], next + '-05')) ok('下一年 1 月能新建凭证');
await shot('next-year-voucher');

await context.close().catch(() => {});
checkConsole(consoleErrors);
