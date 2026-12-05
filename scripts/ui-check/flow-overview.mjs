// 今日和概览（和 flow-production.mjs 同一组，接在它后面，用同一个实例）：今日分组（每张订单只在服务端算好的那一组，
// 含规格对不上的订单）、经营概况的统计日期、到货页只读最近、地址里乱写的筛选当作没筛选、原材料概览里没算进去的说明。全部虚构数据。
import { BASE, businessDay, call, desktopFlow, fail, ok } from './lib.mjs';
const { context, page, consoleErrors, shot, open, api, step } = await desktopFlow('pt');

// 今日：每张订单只在一组里，放在服务端算好的那一组（和订单详情同一套“下一步”）
await step('今日分组', async () => {
  await page.goto(BASE + '#dashboard');
  await page.locator('.td-group').first().waitFor();
  const today = await api('/api/business/today');
  const titles = { schedule: '待排产', complete: '待完工', ship: '可发货' };
  // 每组默认只列最急的几条，先把“全部 N 条”展开
  for (const more of await page.locator('.td-group button.td-all').all()) await more.click();
  const seen = new Map();
  for (const [group, title] of Object.entries(titles)) {
    const numbers = await page.locator(`.td-group[aria-label="${title}"] .td-no`).allInnerTexts();
    for (const n of numbers) seen.set(n, [...(seen.get(n) || []), group]);
  }
  const wrong = today.todo.filter((o) => (seen.get(o.number) || []).join() !== o.group);
  if (wrong.length) fail('今日分组和服务端给的不一致：' + wrong.map((o) => o.number + ' 应在 ' + o.group + ' 实际 ' + (seen.get(o.number) || []).join('/')).join('；'));
  else ok('今日 ' + today.todo.length + ' 张订单各在一组，和服务端一致');
  await shot('今日');
});

// 今日：明细规格和产品现在对不上的订单已经进了别的分组时，提示挂在那一行下面，不再在“要核对订单”里多列一次
// （modules/overview/web/today-groups.ts 的 specCheckOrders）。造一张两行的订单：一行照常，一行规格写错；看完取消掉
await step('今日规格对不上的订单只出现一次', async () => {
  const stock = (await api('/api/warehouse/items?kind=finished')).find((s) => s.availableUnits >= 20000 && s.length && s.width && s.dimensionUnit);
  if (!stock) throw new Error('种子里没有带尺寸、有库存的成品');
  const date = businessDay(),
    line = { productId: stock.productId, quantity: 10, unitPriceCents: 100 };
  const order = await call(page, 'POST', '/orders', { customerId: stock.customerId, orderDate: date, deliveryDate: date, status: '已确认', lines: [line, { ...line, specification: '999×999×999' }], requestId: crypto.randomUUID() });
  if (!order.id) throw new Error('无法新建规格对不上的虚构订单：' + order.error);
  const placed = (await api('/api/business/today')).todo.find((o) => o.id === order.id);
  if (!placed?.mismatches?.length) throw new Error('服务端没把这张订单放进分组、或没带规格提示：' + JSON.stringify(placed));
  // 上一步已停在 #dashboard，接口建的订单页面不知道，整页刷新再读
  await page.goto(BASE + '#dashboard');
  await page.reload();
  await page.locator('.td-group').first().waitFor();
  for (const more of await page.locator('.td-group button.td-all').all()) await more.click();
  const rows = page.locator('.td-group .td-row', { has: page.locator('.td-no', { hasText: order.number }) });
  const count = await rows.count(),
    hint = count ? await rows.first().locator('.record-hint').allInnerTexts() : [];
  await shot('今日规格对不上');
  if (count !== 1) fail('规格对不上的订单 ' + order.number + ' 在今日页出现了 ' + count + ' 次（应只在“' + placed.group + '”那一组）');
  else if (!hint.join().includes('规格和产品现在的不一样')) fail('规格对不上的提示没挂在那一行下面：' + hint.join(' | '));
  else ok('规格对不上的订单只在一组里出现一次，提示挂在那一行下面');
  const cancelled = await call(page, 'POST', '/orders/' + order.id + '/cancel', { expectedVersion: order.version, requestId: crypto.randomUUID(), reason: '虚构：看完今日分组' });
  if (cancelled.error) fail('取消看完的虚构订单失败：' + cancelled.error);
});

// 今日“经营概况”的统计日期（和列表筛选同一个日期件）：换范围后订单总数跟着变，和服务端按同样日期算的一致
await step('经营概况统计日期', async () => {
  await page.goto(BASE + '#dashboard');
  await page.getByRole('tab', { name: '经营概况' }).click();
  const range = page.getByLabel('统计日期范围');
  await range.waitFor();
  const total = page.getByRole('link', { name: /^订单总数/ }).locator('strong');
  /** 页面上的订单总数，和“查看订单”带的日期让服务端算的总数 */
  const read = async () => {
    const href = (await page.getByRole('link', { name: /^订单总数/ }).getAttribute('href')) || '';
    const q = new URLSearchParams(href.split('?')[1] || '');
    const query = new URLSearchParams({ withMetrics: '1' });
    if (q.get('range') === 'custom') for (const k of ['start', 'end']) if (q.get(k)) query.set(k, q.get(k));
    // 订单总数含待确认和已取消：按状态分的张数加起来
    const byStatus = (await api('/api/dashboard?' + query)).byStatus || [];
    return { shown: Number(await total.innerText()), server: byStatus.reduce((n, x) => n + Number(x.count), 0) };
  };
  const two = await read();
  await shot('经营概况-最近两个月');
  await range.selectOption('all');
  await page.waitForFunction((n) => {
    const el = [...document.querySelectorAll('main a')].find((a) => a.textContent.startsWith('订单总数'));
    return el && Number(el.querySelector('strong')?.textContent) !== n;
  }, two.shown, { timeout: 8000 }).catch(() => {});
  const all = await read();
  await shot('经营概况-全部日期');
  await page.setViewportSize({ width: 390, height: 844 });
  const bar = page.locator('main .filter-bar').first();
  const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  await page.waitForTimeout(500); // 换宽度后侧栏收起有动画，等它放完再截图
  await shot('经营概况-手机');
  await page.setViewportSize({ width: 1440, height: 900 });
  if (two.shown !== two.server || all.shown !== all.server) fail('统计日期下的订单总数和服务端不一致：' + JSON.stringify({ two, all }));
  else if (all.shown <= two.shown) fail('换成全部日期后订单总数没变多：' + two.shown + ' → ' + all.shown);
  else if (wide || !(await bar.count())) fail('手机宽度下统计日期一栏超出屏幕或不见了');
  else ok('经营概况统计日期：最近两个月 ' + two.shown + ' 张 → 全部日期 ' + all.shown + ' 张，和服务端一致');
});

// 到货页默认只读待处理和最近 90 天，“显示更早的记录”读全部
await step('到货只读最近', async () => {
  await open('#warehouse?arrivals=1');
  const note = page.locator('.record-recent-note');
  await note.waitFor();
  if (!/最近|以后的到货记录/.test(await note.innerText())) fail('到货页没说只列了最近的记录');
  await note.getByRole('button', { name: '显示更早的记录' }).click();
  await note.waitFor({ state: 'detached', timeout: 5000 });
  ok('到货页“显示更早的记录”读了全部');
});

// 地址是人能手改的：不认识的订单状态、客户编号、日期当作没筛选，不能冒出服务端的英文校验报错
await step('地址里乱写的筛选', async () => {
  // 每个地址从新页面打开，等订单列表读完，避开上一组的行和首次加载的占位行。
  const openAddress = async (hash) => {
    await page.goto('about:blank');
    await page.goto(BASE + hash);
    await page.getByRole('button', { name: '新建订单', exact: true }).and(page.locator('button:enabled')).waitFor();
  };
  const toggle = async () => (await page.locator('main .filter-popover-toggle').innerText()).trim();
  const rows = () => page.locator('main tbody tr').count();
  await openAddress('#orders?scope=all');
  const all = await rows();
  // 先看一个认识的状态：按钮写“筛选 1”，下面“只写筛选”的判断才说明问题
  await openAddress('#orders?scope=all&status=已确认');
  if ((await toggle()) !== '筛选 1') fail('status=已确认 的筛选按钮应写“筛选 1”：' + (await toggle()));
  // 状态下拉在“筛选”弹层里；带上了条件时按钮写“筛选 N”，当作没筛选就只写“筛选”、行数和不筛一样
  for (const hash of ['#orders?scope=all&status=草稿', '#orders?scope=all&status=abc&customerId=xyz']) {
    await openAddress(hash);
    const alerts = (await page.locator('[role="alert"]').allInnerTexts()).join(' | ');
    const label = await toggle();
    const count = await rows();
    if (alerts || label !== '筛选' || count !== all)
      fail(hash + ' 出了报错或带上了不认识的筛选：' + JSON.stringify({ alerts, toggle: label, rows: count, all }));
    else ok(hash + ' 当作没筛选，列出 ' + all + ' 行');
  }
  // 自定义日期两头都不认识：不报错、不按日期筛（按钮仍算“自定义日期”这一项，见交接单）
  await openAddress('#orders?scope=all&range=custom&start=bad&end=2026-13-40');
  const alerts = (await page.locator('[role="alert"]').allInnerTexts()).join(' | ');
  if (alerts || (await rows()) !== all) fail('乱写的自定义日期出了报错或按日期筛了：' + JSON.stringify({ alerts, rows: await rows(), all }));
  else ok('乱写的自定义日期不筛，列出 ' + all + ' 行');
  await shot('地址乱写的状态');
});

// 原材料概览：有纸板尺寸不全、没算进总面积时，“另有 N 种……没算进去”要真的看得见（不能只在 DOM 里）
await step('概览里没算进去的说明', async () => {
  const post = (path, body) =>
    page.evaluate(
      async ([p, b]) => {
        const { csrf } = await (await fetch('/api/auth/state')).json();
        const r = await fetch(p, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-ERP-Auth-Token': csrf }, body: JSON.stringify(b) });
        const value = await r.json();
        if (!r.ok) throw new Error(p + '：' + (value.message || r.status));
        return value;
      },
      [path, body],
    );
  const item = await post('/api/warehouse/items', { name: '虚构无尺寸纸板', kind: 'raw' });
  await post('/api/warehouse/items/' + item.id + '/move', {
    expectedVersion: item.version,
    requestId: crypto.randomUUID(),
    action: 'in',
    quantity: '30',
    date: new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()),
    notes: '虚构盘盈',
    acknowledged: true,
  });
  await open('#warehouse');
  const note = page.locator('.list-summary .list-summary-note');
  await note.first().waitFor({ state: 'visible', timeout: 5000 });
  const text = await note.first().innerText();
  if (!/另有 \d+ 种.*没算进去/.test(text)) fail('概览说明不对：' + text);
  else ok('原材料概览看得见：' + text);
  // 口径说明照旧收起，不把一排统计挤乱
  const hidden = await page.locator('.list-summary small:not(.list-summary-note)').evaluateAll((els) => els.every((e) => getComputedStyle(e).display === 'none'));
  if (!hidden) fail('概览的口径说明没收起');
  await shot('原材料概览说明');
});

if (consoleErrors.length) fail('控制台报错：' + consoleErrors.join(' | ').slice(0, 300));
await context.close();
