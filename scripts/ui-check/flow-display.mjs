// 页面显示和权限（和 flow-operations.mjs 同一组，接在 flow-shipping.mjs 后面，用同一个实例）：网关出错的提示、
// 只读账号看不到改单据的按钮、弹窗底栏的“更多”菜单在屏幕里、平板宽度提示不挡勾选条、到货详情逐行的入库数和流水（看完撤销这张）。
// 全部虚构数据。
import { BASE, SP, businessDay, call, checkConsole, desktopFlow, fail, go, login, ok, openChrome } from './lib.mjs';
const { context, page, consoleErrors, dialog, shot, open, api, step } = await desktopFlow('od');
const panel = () => page.locator('.detail-panel');
const arrivals = async () => await api('/api/flow?kind=arrival');

await step('网关出错', async () => {
  await page.route('**/api/orders**', (route) =>
    route.fulfill({ status: 502, contentType: 'text/html', body: '<html><body>502 Bad Gateway</body></html>' }),
  );
  await page.goto(BASE + '#orders');
  await page.getByText('服务暂时不可用').first().waitFor({ timeout: 8000 });
  await shot('网关出错');
  if (await page.getByText(/Unexpected token|JSON/).count()) fail('网关出错时露出了语法错误');
  else ok('网关出错显示“服务暂时不可用”');
  await page.unroute('**/api/orders**');
});

// 只读账号：看得到到货和退货记录，看不到“采购退货”按钮
await step('只读账号', async () => {
  const viewer = await openChrome({ width: 1440, height: 900 });
  try {
    await login(viewer.page, '虚构只读');
    const target = (await viewer.page.evaluate(async () => (await fetch('/api/flow?kind=arrival')).json())).find(
      (a) => a.status === 'confirmed',
    );
    await viewer.page.goto(BASE + '#warehouse?arrivals=1&doc=' + target.id);
    await viewer.page.locator('.detail-panel').waitFor();
    await viewer.page.waitForTimeout(800);
    const buttons = await viewer.page.locator('.detail-panel button, .detail-panel [role=menuitem]').allInnerTexts();
    if (buttons.some((b) => /采购退货|更正到货单|撤销/.test(b))) fail('只读账号看到了改单据的按钮：' + buttons.join(' | '));
    else ok('只读账号看不到采购退货、更正这些按钮');
    await viewer.page.screenshot({ path: `${SP}/o-只读到货详情.png` });
    // 能看记录就能看它的关联记录与修改历史（和助手查修改历史同一个判断）
    await viewer.page.locator('.detail-panel .more-menu summary').first().click();
    await viewer.page.getByRole('menuitem', { name: '关联记录与修改历史', exact: true }).click();
    const box = viewer.page.locator('[role="dialog"][aria-modal="true"]').last();
    await box.getByText(/^最近修改 \d+$/).waitFor({ timeout: 8000 });
    if (await box.locator('.form-message.tone-danger').count()) fail('只读账号打开关联记录与修改历史报错：' + (await box.locator('.form-message.tone-danger').innerText()));
    else ok('只读账号能看关联记录与修改历史：' + (await box.getByText(/^最近修改 \d+$/).innerText()));
    await viewer.page.screenshot({ path: `${SP}/o-只读修改历史.png` });
    await viewer.page.keyboard.press('Escape');
    // 新建订单、安排生产的链接：只读账号不打开编辑窗，只用一句话说明原因
    for (const hash of ['#orders?create=1', '#production?create=1']) {
      await viewer.page.goto(BASE + hash);
      const why = viewer.page.locator('.toast-error, .form-message.tone-danger', { hasText: '只能查看' }).first();
      await why.waitFor({ timeout: 8000 });
      if (await viewer.page.locator('[role="dialog"][aria-modal="true"]').count())
        fail('只读账号打开了新建窗口：' + hash);
      else ok('只读账号点 ' + hash + ' 只提示：' + (await why.innerText()));
    }
  } finally {
    await viewer.context.close();
  }
});

// 弹窗底栏的“更多”：底栏有毛玻璃（backdrop-filter），菜单以前被推到屏幕外面看不见。打开后要整个在屏幕里、没被盖住
// 菜单在打开后的下一帧才摆到位（modules/core/web/MoreMenu.tsx：toggle 后 requestAnimationFrame），等它摆好再量，最多 1 秒
const menuOnScreen = async () => {
  let last = { shown: false };
  for (let i = 0; i < 10 && !last.shown; i++) {
    if (i) await page.waitForTimeout(100);
    last = await menuBox();
  }
  return last;
};
const menuBox = () =>
  page.evaluate(() => {
    const list = document.querySelector('details.more-menu[open] .more-menu-list');
    if (!list) return { shown: false };
    const r = list.getBoundingClientRect(),
      hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(r.height / 2, 16));
    return {
      shown: r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && !!hit && list.contains(hit),
      box: [r.left, r.top, r.right, r.bottom].map(Math.round),
    };
  });
await step('弹窗底栏的更多菜单', async () => {
  await open('#purchases');
  const waiting = (await api('/api/purchases')).find((p) => (p.orderStatus || p.status) === '待订货');
  if (!waiting) throw new Error('没有待订货的采购单');
  await page.getByRole('checkbox', { name: '选择 ' + waiting.number }).check();
  await page.getByRole('region', { name: '已选记录的操作' }).getByRole('button', { name: /导出订货单/ }).click();
  await dialog().waitFor();
  await dialog().locator('.editor-footer summary', { hasText: '更多' }).click();
  const sheet = await menuOnScreen();
  await shot('订货单底栏更多');
  if (!sheet.shown) fail('订货单导出窗底栏的“更多”菜单不在屏幕里：' + JSON.stringify(sheet.box));
  else if (!(await dialog().getByRole('menuitem', { name: '预览 Word 排版' }).isVisible())) fail('订货单“更多”里看不到“预览 Word 排版”');
  else ok('订货单导出窗底栏的“更多”在屏幕里 ' + JSON.stringify(sheet.box));
  // Esc 先关菜单、焦点回到“更多”，窗口还在
  await page.keyboard.press('Escape');
  const after = await page.evaluate(() => ({ open: !!document.querySelector('details.more-menu[open]'), focus: document.activeElement?.tagName }));
  if (after.open || after.focus !== 'SUMMARY' || !(await dialog().count())) fail('Esc 没有只关菜单：' + JSON.stringify(after));
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await dialog().waitFor({ state: 'detached', timeout: 5000 });
  // 登记完工窗（从页头进来，不登记；生产页默认是排产板，没有表格行）
  await page.goto(BASE + '#production');
  const header = page.locator('main').getByRole('button', { name: '登记完工', exact: true }).first();
  await header.waitFor();
  await header.click();
  await dialog().waitFor();
  await dialog().locator('.editor-footer summary', { hasText: '更多' }).click();
  const done = await menuOnScreen();
  if (!done.shown) fail('登记完工窗底栏的“更多”菜单不在屏幕里：' + JSON.stringify(done.box));
  else ok('登记完工窗底栏的“更多”在屏幕里 ' + JSON.stringify(done.box));
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await dialog().waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
});

// 平板宽度：底部勾选条还在时弹出的提示要在勾选条上面，不能挡住按钮
await step('平板勾选条和提示', async () => {
  const tablet = await openChrome({ width: 768, height: 1024 });
  try {
    await login(tablet.page);
    const p = tablet.page;
    await p.goto(BASE + '#purchases');
    await p.locator('main tbody tr').first().waitFor();
    const purchases = await p.evaluate(async () => (await fetch('/api/purchases')).json());
    const [a, b] = [purchases[0], purchases.find((x) => x.supplierId !== purchases[0].supplierId)];
    await p.getByRole('checkbox', { name: '选择 ' + a.number }).check();
    await p.getByRole('checkbox', { name: '选择 ' + b.number }).check();
    const bar = p.getByRole('region', { name: '已选记录的操作' });
    await bar.getByRole('button', { name: /导出订货单/ }).click();
    const notice = p.locator('.toast').first();
    await notice.waitFor({ timeout: 5000 });
    const [n, s] = [await notice.boundingBox(), await bar.boundingBox()];
    await p.screenshot({ path: `${SP}/o-平板勾选条和提示.png` });
    if (!n || !s || n.y + n.height > s.y + 1) fail('平板宽度下提示挡住了勾选条：' + JSON.stringify({ n, s }));
    else ok('平板宽度下提示在勾选条上面');
  } finally {
    await tablet.context.close();
  }
});

// 到货详情：同一库存品两行（不挂采购单，3 张、7 张）的到货单，“到货明细”每行的入库数各是各的（不是每行都写总数），
// “入库流水”两笔各列一次；再换到另一张到货单，不残留这张的流水（modules/flow/server/rules/arrivals.ts 按行配流水、
// modules/flow/web/FlowDocSections.tsx 去重）。看完撤销这张，后面的流程挑已入库的到货单时挑不到它
await step('到货详情逐行流水', async () => {
  const raw = (await api('/api/warehouse/items')).find((i) => i.kind === 'raw' && !i.archived);
  const supplier = (await api('/api/suppliers'))[0];
  const { name, unit, specification, length, width, height, dimensionUnit, material, flute } = raw;
  const item = { name, unit, specification, length, width, height, dimensionUnit, material, flute };
  const line = (quantity) => ({ stockId: raw.id, item, quantity, differenceReason: '虚构无采购单到货' });
  const draft = await call(page, 'POST', '/flow/arrival', { date: businessDay(), supplierId: supplier.id, reference: '虚构-' + Date.now(), lines: [line('3'), line('7')], requestId: crypto.randomUUID() });
  const preview = draft.error ? draft : await call(page, 'POST', '/flow/' + draft.id + '/preview', {});
  const doc = preview.error ? preview : await call(page, 'POST', '/flow/' + draft.id + '/confirm', { previewDigest: preview.previewDigest, requestId: crypto.randomUUID(), acknowledged: true });
  if (doc.error) throw new Error('无法建两行同库存品的虚构到货单：' + doc.error);
  /** 打开一张到货单，读“到货明细”每行最后一个数（入库数）和“入库流水”每笔的流水号 */
  const read = async ({ id, number }) => {
    await go(page, '#warehouse?arrivals=1&doc=' + id);
    await panel().getByText(number).first().waitFor({ timeout: 8000 });
    await panel().locator('section.record-section h3', { hasText: '入库流水' }).waitFor({ timeout: 8000 });
    await page.waitForTimeout(500);
    return panel().evaluate((el) => {
      const section = (title) => [...el.querySelectorAll('section.record-section')].find((s) => s.querySelector('h3')?.textContent.trim() === title);
      const stocked = [...(section('到货明细')?.querySelectorAll('tbody tr') || [])].map((tr) => tr.querySelectorAll('td')[2]?.textContent.match(/(\d[\d.]*)[^\d.]*$/)?.[1]);
      const moves = [...(section('入库流水')?.querySelectorAll('tbody td[title^="流水号"]') || [])].map((td) => td.title.replace('流水号 ', ''));
      return { stocked, moves };
    });
  };
  const mine = await read(doc);
  await shot('到货详情逐行流水');
  const other = (await arrivals()).find((a) => a.id !== doc.id && a.status === 'confirmed');
  if (!other) throw new Error('没有另一张已入库的到货单可换');
  const next = await read(other);
  const left = next.moves.filter((id) => mine.moves.includes(id));
  if (mine.stocked.join() !== '3,7') fail('同一库存品两行的入库数应各是 3、7：' + mine.stocked.join('、'));
  else if (mine.moves.length !== 2 || new Set(mine.moves).size !== 2) fail('入库流水应两笔各列一次：' + mine.moves.join('、'));
  else if (left.length) fail('换到另一张到货单还留着上一张的流水：' + left.join('、'));
  else ok('同一库存品两行的到货单：入库数各是 3、7，入库流水两笔各列一次，换单不残留');
  const undone = await call(page, 'POST', '/flow/' + doc.id + '/reverse', { version: doc.version, reason: '虚构：看完到货详情', acknowledged: true });
  if (undone.error) fail('撤销看完的虚构到货单失败：' + undone.error);
});

checkConsole(consoleErrors, /status of (403|502)/);
await context.close();
