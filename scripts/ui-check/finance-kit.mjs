// 财务流程共用：财务窗口的填写帮手、调财务接口、把待记账凭证一次走完（走接口），
// 和各组开头用接口准备的前置数据。只走公开接口，和页面上的按钮发同样的请求。
import { mkdirSync } from 'node:fs';
import { SP, businessDay, call, fail, go } from './lib.mjs';

export const today = businessDay();
export const period = today.slice(0, 7);
export const shotsDir = SP + '/finance-shots';
mkdirSync(shotsDir, { recursive: true });

/** 本月启用财务、建一个资金账户（有了账户才能开收付款单） */
async function openBooksVia({ fin, must }) {
  const settings = await must('读财务设置', fin('GET', '/settings'));
  await must('启用财务', fin('POST', '/opening/enable', { period, taxpayer: 'general', version: settings.version, rows: [] }));
  await must('建资金账户', fin('PUT', '/cash/accounts', { name: '虚构基本户', kind: 'bank', accountCode: '1002' }));
}

/**
 * 财务各组的起点（和 basics + ledger 点出来的状态一样）：启用财务、建资金账户、关审核分离、
 * 本月待补税率的单据按 13% 未税补上、生成凭证并记账。
 */
async function prepareBooksVia(books) {
  const { fin, must, sync, postAll } = books;
  await openBooksVia(books);
  await sync();
  const enabled = await fin('GET', '/settings');
  await must('关审核分离', fin('PUT', '/settings', { version: enabled.version, requireSeparateApprover: false }));
  await bookPendingVia(books);
}
/** 本月待补税率的单据按 13% 未税一起补上，可记账的生成凭证，再把凭证都记账 */
async function bookPendingVia({ fin, must, postAll }) {
  const missing = ((await fin('GET', `/monthly-ledger?period=${period}&missingTax=1&pageSize=200`)).rows || []).filter(
    (r) => Number(r.missing_tax) && r.id,
  );
  const items = [];
  for (const r of missing) items.push({ id: r.id, version: (await fin('GET', '/events/' + r.id)).version });
  if (items.length) await must('补税率', fin('POST', '/tax-completion/batch', { items, rate: '13', mode: '未税' }));
  for (const e of (await fin('GET', '/events?status=ready&pageSize=200')).rows || [])
    if (!e.voucher_id) await must('生成凭证', fin('POST', '/events/' + e.id + '/generate', { version: e.version }));
  await postAll();
}
/** 照第一张到货的供应商和第一行料新建一张到货（lines 给数量、单价等），核对入库确认，回确认结果（出错带 error） */
async function confirmArrivalVia(page, reference, line) {
  const seed = ((await call(page, 'GET', '/flow?kind=arrival')) || [])[0];
  const first = seed.lines[0];
  const saved = await call(page, 'POST', '/flow/arrival', {
    requestId: crypto.randomUUID(),
    supplierId: seed.supplierId,
    date: today,
    reference,
    lines: [{ stockId: first.stockId, item: first.item, ...line(first) }],
  });
  const preview = await call(page, 'POST', '/flow/' + saved.id + '/preview', {});
  return call(page, 'POST', '/flow/' + saved.id + '/confirm', {
    previewDigest: preview.previewDigest,
    requestId: crypto.randomUUID(),
    acknowledged: true,
  });
}
/** 收某个客户一笔款，全额核销它余额最大的那张应收（ledger 第 D 节点出来的那种），再记账 */
async function prepareReceiptVia({ fin, must, postAll }, partyName) {
  const ob = ((await fin('GET', '/obligations?kind=receivable&pageSize=200')).rows || [])
    .filter((o) => String(o.party_name).includes(partyName) && Number(o.balance) > 0)
    .sort((a, b) => Number(b.balance) - Number(a.balance))[0];
  if (!ob) throw new Error(partyName + ' 没有未收的应收');
  const account = ((await fin('GET', '/cash/accounts?pageSize=50')).rows || [])[0];
  const doc = await must(
    '建收款',
    fin('PUT', '/cash/documents', {
      kind: 'receipt',
      date: today,
      method: '银行',
      accountId: Number(account.id),
      partyId: Number(ob.party_id),
      amount: Number(ob.balance),
      description: '虚构收款',
    }),
  );
  const allocations = [{ obligationId: Number(ob.id), version: Number(ob.version), amount: Number(ob.balance), discount: 0 }];
  await must('确认收款并核销', fin('POST', '/cash/documents/' + doc.id + '/confirm', { version: doc.version, allocations }));
  await postAll();
}

/**
 * 结账页“业务单据”没处理完时按状态逐项列，每项点一次（closing 是结账检查，页面在结账页上）：
 * 待算成本那项“去计算成本”落到成本页的计算成本；别的“去处理”落到业务单据页、地址带上那项的状态
 */
async function checkEventsLinkVia(page, closing) {
  const step = closing.steps.find((s) => s.key === 'events' && !s.ok);
  if (!step?.parts?.length) return fail('结账检查的“业务单据”一步已经放行或没有分项，没测到“去处理”的落点');
  const back = await page.evaluate(() => location.hash);
  const items = page.locator('.fb-steps li', { hasText: '业务单据都已生成凭证或处理完' }).locator('.fb-step-jobs a');
  const hrefs = await items.evaluateAll((as) => as.map((a) => a.getAttribute('href')));
  const expected = step.parts.map((p) =>
    p.status === 'cost_pending'
      ? '#finance-costs?tab=costing'
      : '#finance-ledger?tab=events&status=' + (p.status === 'unsynced' ? 'all' : p.status),
  );
  if (JSON.stringify(hrefs) !== JSON.stringify(expected))
    return fail('结账页业务单据分项的链接是 ' + hrefs.join('、') + '，应为 ' + expected.join('、'));
  for (const [i, part] of step.parts.entries()) {
    const link = items.nth(i);
    const name = (await link.innerText()).trim();
    const want = part.status === 'cost_pending' ? '去计算成本' : '去处理';
    if (name !== want) fail('分项 ' + part.status + ' 的链接写的是“' + name + '”，应为“' + want + '”');
    await link.click();
    await page.waitForFunction((h) => location.hash === h, expected[i], { timeout: 5000 }).catch(() => {});
    const landed = await page.evaluate(() => location.hash);
    if (landed !== expected[i]) fail('分项 ' + part.status + ' 点了落到 ' + landed + '，应为 ' + expected[i]);
    else if (part.status === 'cost_pending')
      await page.getByRole('button', { name: /计算 .* 成本/ }).waitFor({ timeout: 5000 })
        .then(() => console.log('结账页去计算成本 ok'), () => fail('“去计算成本”落到成本页后没有“计算 某月 成本”按钮'));
    else {
      // 业务单据页按地址的 status 落筛选（ledger/EventsTab.tsx 的 initialStatus）：还没同步的链到“全部”，下拉值是空串
      const want = part.status === 'unsynced' ? '' : part.status;
      const picked = await page.getByLabel('单据状态').waitFor({ timeout: 5000 })
        .then(() => page.getByLabel('单据状态').inputValue(), () => null);
      if (picked !== want)
        fail('分项 ' + part.status + ' 落到业务单据页后筛选是 ' + JSON.stringify(picked) + '，应为 ' + JSON.stringify(want));
      else console.log('结账页去处理 ok', part.status);
    }
    await go(page, back);
    await page.locator('.fb-closing').first().waitFor();
  }
}

/**
 * 在固定资产页签点“新建固定资产”，填一项虚构设备（FICT-A1，原值 1200、用 12 个月，
 * 折旧进 560205、从 1002 付款）并保存；记账由调用方接着做
 */
async function addAssetVia(page, { text, combo, save }) {
  await go(page, '#finance-costs?tab=assets');
  await page.getByRole('button', { name: '新建固定资产' }).click();
  await page.waitForTimeout(400);
  await text('编号', 'FICT-A1');
  await text('名称', '虚构设备');
  await text('类别', '设备');
  await text('部门', '虚构部门');
  await text('原值', '1200');
  await text('使用月数', '12');
  await combo('折旧费用科目', '560205');
  await combo('付款科目', '1002');
  await save('保存资产');
}

export function financeKit(page) {
  const dlg = () => page.locator('[role="dialog"][aria-modal="true"]').last();
  const modals = () => page.locator('[role="dialog"][aria-modal="true"]').count();
  const field = (label) => dlg().locator('label.field', { hasText: label }).first();
  const text = (label, v) => field(label).locator('input,textarea').first().fill(String(v));
  const pick = (label, v) => field(label).locator('select').first().selectOption(v);
  /** 可搜索的下拉：填字后选第一项；v 为空就选第一项 */
  const combo = async (label, v) => {
    const i = field(label).locator('input').first();
    await i.click();
    if (v) await i.fill(v);
    await page.waitForTimeout(200);
    await i.press('ArrowDown');
    await i.press('Enter');
    await page.waitForTimeout(200);
  };
  /** 等弹窗关掉（最多 timeout 毫秒），代替固定等待 */
  const closed = async (before, timeout = 3000) => {
    for (let waited = 0; waited < timeout && (await modals()) >= before; waited += 100) await page.waitForTimeout(100);
    await page.waitForTimeout(250);
  };
  /** 点窗口里的按钮保存；窗口没关就把报错记成问题（run.mjs 认“dialog error”）并取消 */
  const save = async (label = '保存') => {
    const before = await modals();
    await dlg().getByRole('button', { name: label, exact: true }).click();
    await closed(before);
    const open = await modals();
    if (open) {
      console.log('  dialog error:', label, (await dlg().locator('.form-message.tone-danger').allInnerTexts()).join('|').slice(0, 300));
      await dlg().getByRole('button', { name: '取消', exact: true }).click();
    }
    return !open;
  };
  /** 直接写账的动作都先弹确认窗：点确认窗里的主按钮 */
  const confirmDialog = async () => {
    await dlg().locator('button.primary, button.danger-solid').last().waitFor();
    const before = await modals();
    await dlg().locator('button.primary, button.danger-solid').last().click();
    await closed(before, 5000);
  };
  /**
   * 财务接口；写入带 requestId（和页面一样：页面读走 fin-api.ts 的 finRead、useFinRead，
   * 写在各页签 *-api.ts 用 call<FinanceWrites>() 发、交 finWritten），出错返回 { error }
   */
  const fin = (method, path, body) =>
    call(page, method, '/finance' + path, method === 'GET' ? undefined : { requestId: crypto.randomUUID(), ...body });
  const must = async (what, promise) => {
    const value = await promise;
    if (value?.error) throw new Error(what + '失败：' + value.error);
    return value;
  };
  /**
   * 本月待记账的凭证都提交、审核、记账，和凭证页“提交本页 / 审核本页 / 记账本页”发同样的请求。
   * 点按钮那一遍只在 flow-ledger 里走，别处给后面准备数据用这个。
   */
  const postAll = async () => {
    for (const [status, step] of [['draft', 'submit'], ['pending', 'approve'], ['approved', 'post']]) {
      const rows = (await fin('GET', `/vouchers?period=${period}&status=${status}&pageSize=200`)).rows || [];
      for (const r of rows) {
        const done = await fin('POST', `/vouchers/${r.id}/${step}`, { version: r.version });
        if (done.error) fail('凭证 ' + (r.number || r.id) + ' ' + step + ' 失败：' + done.error);
      }
    }
    await refresh();
  };
  /** 接口改了数据页面不知道：发一次“业务数据变了”，财务页面的列表和详情重新读取 */
  const refresh = () => page.evaluate(() => window.dispatchEvent(new Event('erp-business-changed')));
  /**
   * 服务端在每个财务请求前补扫业务单据（一次最多两批）：接口造了单据，读几次资料检查，
   * 读到没有还没进财务的为止（unsynced 截至本月底）
   */
  const sync = async () => {
    for (let i = 0; i < 20; i++)
      if (!(await must('读资料检查', fin('GET', `/reports/readiness?period=${period}`))).unsynced) return;
  };
  const addAsset = () => addAssetVia(page, { text, combo, save });
  const books = { fin, must, sync, postAll };
  const openBooks = () => openBooksVia(books);
  const prepareBooks = () => prepareBooksVia(books);
  const prepareReceipt = (partyName) => prepareReceiptVia(books, partyName);
  const checkEventsLink = (closing) => checkEventsLinkVia(page, closing);
  const bookPending = () => bookPendingVia(books);
  const confirmArrival = (reference, line) => confirmArrivalVia(page, reference, line);
  return {
    dlg, modals, field, text, pick, combo, closed, save, confirmDialog, fin, must, postAll, refresh, sync, addAsset,
    openBooks, prepareBooks, prepareReceipt, checkEventsLink, bookPending, confirmArrival,
  };
}
