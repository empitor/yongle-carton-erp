// 档案和数据管理点到底：新建客户、新建供应商（列表多一条、页面提示）；归档一个客户再到归档页恢复；
// 归档页永久删除一家客户；数据管理“初始化业务数据”看清理影响、在确认窗里输本人密码后真的清空（放在 records 组最后，清完订单、客户列表是空的）。全部虚构数据。
import { BASE, SP, businessDay, call, fail, login, notice, ok, openChrome, passwordOf, step as stepOn } from './lib.mjs';
const { context, page, consoleErrors } = await openChrome({ width: 1440, height: 900 });
const dialog = () => page.locator('[role="dialog"][aria-modal="true"]').last();
let shots = 0;
const shot = (label) => page.screenshot({ path: `${SP}/r${String(++shots).padStart(2, '0')}-${label}.png` });
const api = (path) => page.evaluate(async (p) => (await fetch(p)).json(), path);
const step = (name, fn) => stepOn(page, name, fn);
const panel = () => page.locator('.detail-panel');
/** 这次操作的页面提示（上一步留下的不算） */
const toast = (pattern) => notice(page, pattern);
/** 详情里的操作：直接的按钮，或者“更多”里的 */
const action = async (name) => {
  const direct = panel().getByRole('button', { name, exact: true });
  if (await direct.count()) return direct.first().click();
  await panel().locator('summary', { hasText: '更多' }).first().click();
  await panel().locator('details[open]').getByRole('menuitem', { name, exact: true }).first().click();
};
await login(page);

// 客户、供应商各自的编辑窗：只有名称必填
for (const [hash, noun, list, name] of [
  ['#customers', '客户', '/api/customers', '虚构界面新客户有限公司'],
  ['#suppliers', '供应商', '/api/suppliers', '虚构界面新纸板厂'],
]) {
  await step('新建' + noun, async () => {
    const before = (await api(list)).length;
    await page.goto(BASE + hash);
    await page.locator('main tbody tr').first().waitFor();
    await page.locator('main').getByRole('button', { name: '新建' + noun, exact: true }).first().click();
    await dialog().waitFor();
    await dialog().getByLabel(noun + '名称', { exact: true }).fill(name);
    await dialog().getByLabel('联系人', { exact: true }).fill('虚构联系人');
    await dialog().getByLabel('联系方式', { exact: true }).fill('0574-9999-0000');
    if (noun === '客户') {
      await dialog().getByRole('button', { name: '新增厂区' }).click();
      await dialog().getByLabel('厂区 1 名称').fill('虚构收货一厂');
      await dialog().getByLabel('厂区 1 地址').fill('虚构一厂路');
    }
    await dialog().getByRole('button', { name: '保存' + noun, exact: true }).click();
    await dialog().waitFor({ state: 'detached', timeout: 8000 });
    const said = await toast(name);
    const after = await api(list);
    const saved = after.find((r) => r.name === name);
    await page.locator('main tbody tr', { hasText: name }).first().waitFor({ timeout: 8000 }).catch(() => {});
    const shown = await page.locator('main tbody tr', { hasText: name }).count();
    await shot('新建' + noun);
    if (after.length !== before + 1 || !saved || saved.phone !== '0574-9999-0000') fail('新建' + noun + '没存上：' + before + ' → ' + after.length);
    else if (!shown) fail('新建的' + noun + '没出现在列表里');
    else if (!/已建立/.test(said)) fail('新建' + noun + '后页面没提示：' + said);
    else ok('新建' + noun + ' ' + name + '：' + said);
  });
}

// 客户详情的厂区一个一块（InfoBlocks）：块头部写厂区名称，默认的那块名称后面另有“默认”小字标记
const siteBlock = (site) =>
  panel().locator('li.kit-block').filter({ has: page.locator('header strong', { hasText: new RegExp('^' + site + '$') }) });
const defaultChip = (site) => siteBlock(site).locator('header .rb-site-default', { hasText: /^默认$/ });

await step('客户增改厂区', async () => {
  const name = '虚构界面新客户有限公司';
  await page.goto(BASE + '#customers');
  await page.getByRole('button', { name: '查看 ' + name }).first().click();
  await defaultChip('虚构收货一厂').waitFor();
  await action('编辑');
  await dialog().getByRole('button', { name: '新增厂区' }).click();
  await dialog().getByLabel('厂区 2 名称').fill('虚构收货二厂');
  await dialog().getByLabel('厂区 2 地址').fill('虚构二厂路');
  await dialog().getByRole('radio', { name: '厂区 2 设为默认' }).check();
  await shot('客户编辑厂区');
  await dialog().getByRole('button', { name: '保存客户', exact: true }).click();
  await dialog().waitFor({ state: 'detached' });
  await page.getByRole('button', { name: '查看 ' + name }).first().click();
  await defaultChip('虚构收货二厂').waitFor();
  await siteBlock('虚构收货二厂').getByText('虚构二厂路').waitFor();
  if (await defaultChip('虚构收货一厂').count()) fail('改了默认厂区后，原来的厂区还标着“默认”');
  const customer = (await api('/api/customers')).find((c) => c.name === name);
  if (customer?.sites?.length !== 2 || !customer.sites.find((s) => s.isDefault && s.name === '虚构收货二厂'))
    fail('客户保存后默认厂区或厂区数量不对');
  else ok('客户详情列出两家厂区，显示新的默认厂区和地址');
});

// 归档刚建的客户（没有订单，能归档），列表里没了；到归档页“客户”里恢复，回到客户列表
await step('归档再恢复客户', async () => {
  const name = '虚构界面新客户有限公司';
  const customer = (await api('/api/customers')).find((c) => c.name === name);
  if (!customer) throw new Error('上一步没建出客户');
  await page.goto(BASE + '#customers');
  await page.getByRole('button', { name: '查看 ' + name }).first().click();
  await panel().waitFor();
  await action('归档');
  await toast(/归档/);
  await page.locator('main tbody tr', { hasText: name }).first().waitFor({ state: 'detached', timeout: 8000 });
  const archived = !(await api('/api/customers')).some((c) => c.id === customer.id);
  await page.goto(BASE + '#trash');
  // 归档页按需加载：等“查看”下拉出来再量
  await page.locator('.recycle-picker span').waitFor();
  const pickerLabel = await page.evaluate(() => {
    const span = document.querySelector('.recycle-picker span');
    const r = span?.getBoundingClientRect();
    return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null;
  });
  if (!pickerLabel || pickerLabel.h > 28 || pickerLabel.w < 24) {
    fail('归档页“查看”标签被挤成竖排换行：' + JSON.stringify(pickerLabel));
  }
  await page.getByLabel('查看哪一类已归档记录').selectOption('customers');
  const row = page.getByRole('button', { name: '查看 ' + name }).first();
  await row.waitFor({ timeout: 8000 });
  await shot('归档页里的客户');
  await row.click();
  await panel().waitFor();
  await action('恢复');
  const said = await toast(/恢复/);
  await row.waitFor({ state: 'detached', timeout: 8000 });
  const back = (await api('/api/customers')).some((c) => c.id === customer.id);
  await page.goto(BASE + '#customers');
  const listed = await page.locator('main tbody tr', { hasText: name }).first().waitFor({ timeout: 8000 }).then(() => true, () => false);
  if (!archived) fail('归档后客户还在在用列表里');
  else if (!back || !listed) fail('归档页点恢复后客户没回到客户列表');
  else ok('客户归档后从归档页恢复：' + said);
});

// 归档页永久删除：归档一家虚构客户，在归档页打开它，“更多 → 删除”，影响清单只列这一家，删完归档页和接口里都没有了
await step('归档页永久删除', async () => {
  const name = '虚构待删客户';
  const made = await call(page, 'POST', '/customers', { name, contact: '', phone: '', address: '', notes: '' });
  if (made.error) throw new Error('建客户失败：' + made.error);
  await page.goto(BASE + '#customers');
  await page.getByRole('button', { name: '查看 ' + name }).first().click();
  await action('归档');
  await toast(/归档/);
  await page.goto(BASE + '#trash');
  await page.getByLabel('查看哪一类已归档记录').selectOption('customers');
  const row = page.getByRole('button', { name: '查看 ' + name }).first();
  await row.click();
  await action('删除');
  const box = page.getByRole('dialog', { name: '删除客户' });
  await box.getByText('会删除 1').waitFor({ timeout: 8000 });
  const impact = (await box.textContent()) || '';
  await shot('归档页永久删除');
  if (!impact.includes(name) || !/删除后不能恢复/.test(impact)) fail('永久删除的影响清单不对：' + impact.slice(0, 160));
  await box.getByRole('button', { name: '删除客户', exact: true }).click();
  await box.waitFor({ state: 'detached', timeout: 8000 });
  const said = await toast(/删除/);
  await row.waitFor({ state: 'detached', timeout: 8000 });
  const left = await api('/api/customers?archived=1');
  if ((Array.isArray(left) ? left : []).some((c) => c.id === made.id)) fail('永久删除后客户还在');
  else ok('归档页永久删除客户：' + said);
});

// 业务数据变了（别处新建了客户，页面收到“业务数据变了”）：客户列表读完之前照常显示旧的，
// 不闪空、不显示“正在更新…”、统计数不变成“—”，新客户读到了才出现（modules/sales/web/useRecordLists.ts 用 useLoad 的 refresh）
await step('业务数据变了列表不闪空', async () => {
  await page.goto(BASE + '#customers');
  await page.locator('main tbody tr').first().waitFor();
  // 先等第一次读完（不在读、统计有数），否则一直在读的样子看不出变化
  await page.locator('.list-toolbar-busy').waitFor({ state: 'detached' });
  await page.locator('.list-summary', { hasNotText: '—' }).waitFor();
  await page.evaluate(() => {
    const seen = { empty: false, busy: false, dash: false };
    const look = () => {
      if (!document.querySelector('main tbody tr')) seen.empty = true;
      if (document.querySelector('.list-toolbar-busy')) seen.busy = true;
      if (/—/.test(document.querySelector('.list-summary')?.textContent || '')) seen.dash = true;
    };
    window.__flash = seen;
    new MutationObserver(look).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  const name = '虚构别处新建客户';
  const made = await call(page, 'POST', '/customers', { name, contact: '', phone: '', address: '', notes: '' });
  if (made.error) throw new Error('建客户失败：' + made.error);
  await page.evaluate(() => window.dispatchEvent(new Event('erp-business-changed')));
  await page.locator('main tbody tr', { hasText: name }).first().waitFor({ timeout: 8000 });
  const seen = await page.evaluate(() => window.__flash);
  if (seen.empty || seen.busy || seen.dash) fail('业务数据变了，客户列表重读时闪了：' + JSON.stringify(seen));
  else ok('业务数据变了，客户列表留着旧的直到新客户读到，没闪空、没显示“正在更新…”');
});

// 订单编辑窗开着时别处改了这张订单（版本加一、页面收到“业务数据变了”）：填的备注还在，
// 保存时版本对不上，窗里照现有的版本冲突提示说原因（modules/sales/web/RecordEditors.tsx 不再按版本号重挂编辑窗）
await step('编辑窗开着时数据变了填的还在', async () => {
  const customer = (await api('/api/customers')).find((c) => c.name === '虚构别处新建客户');
  const product = (await api('/api/products')).find((p) => p.customerId == null || p.customerId === customer?.id);
  if (!customer || !product) throw new Error('没有能下单的虚构客户、产品');
  const date = businessDay(),
    body = { customerId: customer.id, orderDate: date, deliveryDate: date, status: '待确认', lines: [{ productId: product.id, quantity: 10, unitPriceCents: 100 }] };
  const order = await call(page, 'POST', '/orders', { ...body, requestId: crypto.randomUUID() });
  if (!order.id) throw new Error('建订单失败：' + order.error);
  await page.goto(BASE + '#orders');
  await page.reload();
  await page.getByRole('button', { name: '查看 ' + order.number }).first().click();
  await action('编辑');
  const editor = page.getByRole('dialog', { name: '编辑订单' });
  // 备注框包在标签里，填了字以后标签文字带上填的内容，不能按整句对
  const notes = editor.getByLabel('订单备注');
  await notes.fill('虚构：正在填的备注');
  const changed = await call(page, 'PUT', '/orders/' + order.id, { ...body, notes: '虚构：别处改过', version: order.version });
  if (changed.error) throw new Error('别处改订单失败：' + changed.error);
  await page.evaluate(() => window.dispatchEvent(new Event('erp-business-changed')));
  await page.waitForTimeout(1500);
  const kept = await notes.inputValue();
  const errorsBefore = consoleErrors.length;
  await editor.getByRole('button', { name: '保存', exact: true }).click();
  const message = editor.locator('.form-message.tone-danger').first();
  const said = await message.waitFor({ timeout: 8000 }).then(() => message.textContent(), () => '');
  // 版本对不上时订单接口回 400，是这一步要的，不算控制台报错
  consoleErrors.splice(errorsBefore, consoleErrors.length - errorsBefore, ...consoleErrors.slice(errorsBefore).filter((e) => !/status of 400/.test(e)));
  await shot('编辑窗版本冲突');
  const stored = (await api('/api/orders/' + order.id)).notes;
  if (kept !== '虚构：正在填的备注') fail('业务数据变了后编辑窗里填的备注没了：' + kept);
  else if (!/版本已改变|已被其他页面修改/.test(said || '')) fail('版本对不上时编辑窗没说原因：' + said);
  else if (stored !== '虚构：别处改过') fail('版本对不上还是存进去了：' + stored);
  else ok('编辑窗开着时数据变了，填的备注还在；保存时提示：' + said);
  await editor.getByRole('button', { name: '取消', exact: true }).click();
});

// 初始化业务数据：只有本机最高管理员能用；先看清理影响（条数和接口给的一致），再在确认窗里输本人密码：
// 服务端回 409 关窗重看影响、输错被拒、输对清空，订单和客户都清掉。分四步，下面几样四步共用；
// 定位都是用到时才找：确认窗开着时 dialog() 是确认窗，关了就是数据管理窗
const reset = {
  total: 0,
  impact: dialog().locator('.adm-reset-impact'),
  panelError: dialog().locator('.adm-reset .form-message.tone-danger'),
  heading: dialog().getByRole('heading', { name: '初始化业务数据' }),
  confirmButton: dialog().getByRole('button', { name: '确认清空' }),
  passwordBox: dialog().locator('input[type="password"]'),
};
await step('初始化业务数据：看清理影响', async () => {
  const { impact, panelError } = reset;
  const preview = await api('/api/management/reset-preview?scope=business');
  const total = (reset.total = Object.values(preview.tables || {}).reduce((a, b) => a + Number(b), 0));
  if (!total) throw new Error('清理影响里没有业务数据，这一步没测到');
  await page.goto(BASE + '#dashboard');
  await page.locator('.oi-account').click();
  await page.locator('.account-menu').getByRole('menuitem', { name: '数据管理' }).click();
  await dialog().getByRole('heading', { name: '业务数据管理' }).waitFor();
  await dialog().locator('summary', { hasText: '初始化业务数据' }).click();
  await dialog().getByLabel('初始化数据范围').selectOption('business');
  await dialog().getByRole('button', { name: '查看清理影响' }).click();
  await impact.waitFor({ timeout: 8000 });
  const text = await impact.innerText();
  await impact.scrollIntoViewIfNeeded();
  await shot('初始化清理影响');
  if (!text.includes('将清空' + total + '条业务数据')) fail('清理影响写的条数和接口不一致（接口 ' + total + ' 条）：' + text.slice(0, 120));
  // 再读一次清理影响没读到：上一次的预览和红按钮要一起收掉，只留红字（不照旧的条数去清）。
  // 拦下一次读取造出来（说法是虚构的，用 409 是因为结尾的控制台过滤只放过 409），看完撤掉拦截再读回来
  const readFailed = '虚构：清理影响暂时读不出来。',
    isPreview = (url) => url.pathname === '/api/management/reset-preview';
  await page.route(isPreview, (route) =>
    route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: readFailed }) }),
  );
  await dialog().getByRole('button', { name: '查看清理影响' }).click();
  const readSaid = await panelError.waitFor({ timeout: 8000 }).then(() => panelError.innerText(), () => '');
  const staleImpact = await impact.count();
  await page.unroute(isPreview);
  if (readSaid.trim() !== readFailed) fail('清理影响没读到时，原因没用红字写在面板上：' + readSaid);
  else if (staleImpact) fail('清理影响没读到时，上一次的预览和“永久清空所选范围”还留着');
  else ok('清理影响没读到：红字写着原因，上一次的预览和红按钮收掉了');
  await dialog().getByRole('button', { name: '查看清理影响' }).click();
  await impact.waitFor({ timeout: 8000 });
});

await step('初始化业务数据：确认窗、服务端回 409', async () => {
  const { total, impact, panelError, heading, confirmButton, passwordBox } = reset;
  // 点红按钮先出确认窗：写明范围和条数，没填密码时“确认清空”是灰的
  await impact.getByRole('button', { name: '永久清空所选范围' }).click();
  await heading.waitFor();
  await shot('初始化确认窗');
  const asked = await dialog().innerText();
  if (!asked.includes('将清空' + total + '条业务数据') || !asked.includes('全部业务记录')) fail('确认窗没写明范围和条数：' + asked.slice(0, 160));
  else if (!(await confirmButton.isDisabled())) fail('没填密码时“确认清空”不是灰的');
  else ok('初始化确认窗写明清空 ' + total + ' 条，没填密码时“确认清空”是灰的');
  // 服务端回 409（预览以后范围变了）：关窗、清掉面板上的预览、那句话写在面板上，数据不动。
  // 拦下一次提交造出 409（说法是虚构的），看完撤掉拦截；这次的 409 不算控制台报错（结尾的过滤放过 409）
  const conflictSaid = '虚构：预览以后又有人加了记录，请重新查看清理影响。',
    isReset = (url) => url.pathname === '/api/management/reset';
  await page.route(isReset, (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ message: conflictSaid, code: 'preview-changed' }) })
      : route.continue(),
  );
  const customersBefore = (await api('/api/customers')).length;
  await passwordBox.fill('Fictional-Conflict-2026');
  await confirmButton.click();
  const closedOnConflict = await heading
    .waitFor({ state: 'detached', timeout: 8000 })
    .then(() => true, () => false);
  await page.unroute(isReset);
  // 原因用红字（FormMessage）留在面板上，不自己消失，直到重新点“查看清理影响”
  const panelSaid = await panelError.waitFor({ timeout: 8000 }).then(() => panelError.innerText(), () => '');
  const impactLeft = await dialog().locator('.adm-reset-impact').count(),
    customersAfter = (await api('/api/customers')).length;
  await shot('初始化服务端回409');
  await page.waitForTimeout(1500);
  const stays = await panelError.count();
  if (!closedOnConflict) fail('服务端回 409 后确认窗没关');
  else if (impactLeft) fail('服务端回 409 后面板上的预览还在');
  else if (panelSaid.trim() !== conflictSaid) fail('服务端回 409 的那句话没用红字写在面板上：' + panelSaid);
  else if (!stays) fail('服务端回 409 的红字自己消失了');
  else if (customersAfter !== customersBefore) fail('服务端回 409 时数据变了：客户 ' + customersBefore + ' → ' + customersAfter);
  else ok('服务端回 409：确认窗关了、预览清掉、面板上红字写着那句话且留着，客户还是 ' + customersAfter + ' 家');
});

await step('初始化业务数据：输错密码被拒', async () => {
  const { impact, panelError, heading, confirmButton, passwordBox } = reset;
  // 重新查看清理影响（红字跟着没了）、再开确认窗
  await dialog().getByRole('button', { name: '查看清理影响' }).click();
  await impact.waitFor({ timeout: 8000 });
  if (await panelError.count()) fail('重新查看清理影响后 409 的红字还在');
  await impact.getByRole('button', { name: '永久清空所选范围' }).click();
  await heading.waitFor();
  // 输错密码：窗里说密码不对，一条都没清（服务端回 401 是这一步要的，不算控制台报错）
  const errorsBefore = consoleErrors.length;
  await passwordBox.fill('Fictional-Wrong-2026');
  await confirmButton.click();
  const refused = dialog().locator('.form-message.tone-danger').first();
  const why = await refused.waitFor({ timeout: 8000 }).then(() => refused.innerText(), () => '');
  consoleErrors.splice(errorsBefore, consoleErrors.length - errorsBefore, ...consoleErrors.slice(errorsBefore).filter((e) => !/status of 401/.test(e)));
  await shot('初始化输错密码');
  const stillThere = (await api('/api/customers')).length;
  if (!/密码不正确/.test(why)) fail('输错密码后窗里没说原因：' + why);
  else if (!stillThere) fail('输错密码也清空了');
  else ok('输错密码被拒：' + why + '，客户还有 ' + stillThere + ' 家');
});

await step('初始化业务数据：输对才清空', async () => {
  const { total, heading, confirmButton, passwordBox } = reset;
  // 输对本人密码才清：关窗，结果用页面提示说，面板上不留那句
  await passwordBox.fill(passwordOf('虚构管理员'));
  await confirmButton.click();
  await heading.waitFor({ state: 'detached', timeout: 15000 });
  const said = await toast(/已按实际范围清理/);
  const panelText = await dialog().locator('.adm-reset').innerText();
  const [orders, customers] = [await api('/api/orders'), await api('/api/customers')];
  await shot('初始化之后');
  if (!/^已按实际范围清理 \d+ 条/.test(said)) fail('清空后页面提示没说清清了多少：' + said);
  else if (panelText.includes('已按实际范围清理')) fail('清空后面板上还留着结果那句');
  else if (orders.length || customers.length) fail('清空后还有订单 ' + orders.length + ' 张、客户 ' + customers.length + ' 家');
  else ok('初始化业务数据：影响 ' + total + ' 条，页面提示：' + said);
  // 上面的记录列表（订单）跟着重读：不再显示清空前的记录，说“这个模块还没有记录”
  const emptied = await dialog().locator('.adm-data-table .records-empty').waitFor({ timeout: 8000 }).then(() => true, () => false);
  const left = await dialog().locator('.adm-data-table tbody tr.record-row').count();
  if (!emptied || left) fail('初始化以后数据管理的记录列表没重读，还显示 ' + left + ' 条');
  else ok('初始化以后数据管理的记录列表重读，空了');
  await page.getByRole('button', { name: '关闭窗口' }).last().click();
});

const real = [...new Set(consoleErrors)].filter((e) => !/status of (403|409)/.test(e));
if (real.length) fail('控制台报错：' + real.join(' | ').slice(0, 300));
await context.close();
