// 账号流程：登录页版式、“自动登录”的勾（只在从域名打开时有）、申请账号、管理员审批、改级别要确认、删除账号、退出换账号、忘记密码、重置密码（临时密码）强制改密、手机菜单。虚构数据。
// 只动这里新建的账号，不改种子账号的密码，其他流程还要用。
import { readFileSync } from 'node:fs';
import { BASE, DOMAIN, SERVER_SOURCE, SP, notice, openChrome } from './lib.mjs';

const seed = readFileSync(SERVER_SOURCE, 'utf8');
const [, adminName, adminPassword] = /add\('(虚构管理员)',\s*'([^']+)'/.exec(seed);
const newName = '虚构新员工';
const newPassword = 'Fictional-Applicant-2026';
const finalPassword = 'Fictional-Changed-2026';
const fail = (message) => console.log('ERR: ' + message);

const { context, page, consoleErrors } = await openChrome({ width: 1440, height: 900 });
let shots = 0;
const shot = (label) => page.screenshot({ path: `${SP}/a${String(++shots).padStart(2, '0')}-${label}.png` });
const card = page.locator('.login-card');
const dialog = () => page.locator('[role="dialog"][aria-modal="true"]').last();
const fillLogin = async (name, password, pg = page) => {
  await pg.locator('.login-screen input').nth(0).fill(name);
  await pg.locator('.login-screen input').nth(1).fill(password);
  await pg.locator('.login-card').getByRole('button', { name: '登录', exact: true }).click();
};
// “自动登录”的勾只在从域名打开（lib.mjs 的 DOMAIN，和 flow-filing.mjs 一样）时有，本机打开没有。
// “N 天内自动登录”的勾（天数只在 modules/accounts/shared/password-policy.ts 写，这里不写死）
const keepBox = (pg = page) => pg.locator('.login-card').getByRole('checkbox', { name: /^\d+ 天内自动登录$/ });
/** 登录 Cookie 还有几小时到期 */
const sessionHours = async (ctx = context) => {
  const session = (await ctx.cookies()).find((c) => c.name.endsWith('erp_session'));
  return session ? (session.expires * 1000 - Date.now()) / 3600_000 : 0;
};
/** 勾选框、输入框、登录按钮左边差几像素 */
const keepOffset = (pg) =>
  pg.evaluate(() => {
    const left = (s) => document.querySelector(s)?.getBoundingClientRect().left ?? NaN;
    const edges = [left('.login-card .login-keep input'), left('.login-card form input'), left('.login-card form button.primary')];
    return Math.max(...edges) - Math.min(...edges);
  });
/** 登录表单的几段间距：标签到输入框、字段之间、密码框到按钮，有勾时密码框到勾、勾到按钮各一段 */
const loginGaps = (pg) =>
  pg.evaluate(() => {
    const r = (e) => e.getBoundingClientRect();
    const labels = [...document.querySelectorAll('.login-card form label')];
    const [a, b] = labels;
    const submit = document.querySelector('.login-card form button.primary');
    const keep = document.querySelector('.login-card .login-keep');
    return {
      labelToInput: r(a.querySelector('input')).top - (r(a).top + 16),
      fieldToField: r(b).top - r(a).bottom,
      fieldToButton: r(submit).top - r(b).bottom,
      // 密码框和登录按钮之间夹着“自动登录”那一行，两段各量一次
      fieldToKeep: keep ? r(keep).top - r(b).bottom : NaN,
      keepToButton: keep ? r(submit).top - r(keep).bottom : NaN,
      sameWidth: Math.abs(r(a.querySelector('input')).width - r(submit).width) < 1,
    };
  });
const openMenu = async () => {
  await page.locator('.oi-account').click();
  await page.locator('.account-menu').waitFor();
};
const menuItem = (name) => page.locator('.account-menu').getByRole('menuitem', { name });
// 换账号就是退出登录（菜单里没有单独的“切换账号”了），不弹确认窗
const switchAccount = async () => {
  await openMenu();
  await menuItem('退出登录').click();
  await page.locator('.login-card').waitFor();
};
const openAccounts = async () => {
  await page.locator('.sidebar .erp-nav-item', { hasText: '账号管理' }).click();
  await page.locator('.accounts-page').waitFor();
};

await page.goto(BASE);
await card.waitFor();
await shot('登录页');
if (!(await card.locator('svg.brand-logo').count())) fail('登录页没有商标');
const favicon = await page.evaluate(async () => {
  const response = await fetch(document.querySelector('link[rel="icon"]').href);
  return response.ok && (await response.text()).includes('<svg');
});
if (!favicon) fail('标签页图标加载失败');

// 版式：标签和输入框、字段之间、输入框和按钮之间都要有间距
const gaps = await loginGaps(page);
if (gaps.fieldToField < 12) fail('字段之间太挤 ' + gaps.fieldToField);
if (gaps.fieldToButton < 12) fail('输入框和按钮太挤 ' + gaps.fieldToButton);
if (!gaps.sameWidth) fail('输入框和按钮不一样宽');
// 本机打开（单机版、服务器本机）没有“自动登录”的勾：本机管理员的全权限不放长（从域名打开的在文件最后查）
if (await keepBox().count()) fail('本机打开的登录页不该有“自动登录”的勾');
console.log('登录页版式 ok');

// 短密码也只说“用户名或密码错误”，显示密码按钮能切换
await page.locator('.login-screen input').nth(0).fill(adminName);
await page.locator('.login-screen input').nth(1).fill('short');
const passwordInput = page.locator('.login-screen input').nth(1);
await card.getByRole('button', { name: '显示密码' }).click();
if ((await passwordInput.getAttribute('type')) !== 'text') fail('显示密码按钮不起作用');
await card.getByRole('button', { name: '隐藏密码' }).click();
if ((await passwordInput.getAttribute('type')) !== 'password') fail('隐藏密码按钮不起作用');
await card.getByRole('button', { name: '登录', exact: true }).click();
await card.getByRole('alert').waitFor();
if ((await card.getByRole('alert').innerText()).trim() !== '用户名或密码错误。') fail('短密码的提示不对');
await shot('登录错误');

// 申请账号：全小写的密码提交不了
await card.getByRole('button', { name: '申请账号' }).click();
await shot('申请账号');
const applyInputs = page.locator('.login-screen input');
await applyInputs.nth(0).fill(newName);
await applyInputs.nth(1).fill('alllowercase');
await card.getByRole('button', { name: '提交申请' }).click();
await page.waitForTimeout(300);
if (await card.getByText('申请已提交').count()) fail('全小写的密码也能提交');
if (await applyInputs.nth(1).evaluate((e) => e.validity.valid)) fail('输入框没有拦下全小写的密码');
await applyInputs.nth(1).fill(newPassword);
await applyInputs.nth(2).fill('虚构仓库');
await card.getByRole('button', { name: '提交申请' }).click();
await card.getByText('申请已提交').waitFor();
await shot('申请已提交');
await card.getByRole('button', { name: '返回登录' }).click();

// 还没批准，登录不了
await fillLogin(newName, newPassword);
await card.getByRole('alert').waitFor();
console.log('未批准不能登录 ok');

// 管理员登录，右上角和待处理
await fillLogin(adminName, adminPassword);
await page.locator('.shell').waitFor();
if (!(await page.locator('.sidebar svg.brand-logo').count())) fail('左上角没有商标');
const trigger = await page.locator('.oi-account').innerText();
if (!trigger.includes(adminName) || !trigger.includes('管理员')) fail('右上角没有显示账号和级别：' + trigger);
await page.waitForTimeout(300);
await openMenu();
await shot('账号菜单');
if (await menuItem('账号管理').count()) fail('账号菜单里还有“账号管理”（侧栏已经有了）');
if (await menuItem('切换账号').count()) fail('账号菜单里还有“切换账号”（和退出登录一样）');
await page.keyboard.press('Escape');
if (!(await page.locator('.sidebar .erp-nav-item', { hasText: '账号管理' }).locator('.nav-count').count()))
  fail('侧栏“账号管理”没有待处理数量');
await openAccounts();
await page.getByRole('heading', { name: '待处理' }).waitFor();
await shot('账号管理');
const row = page.locator('.accounts-section tr', { hasText: newName });
await row.getByRole('button', { name: '通过并选级别' }).click();
await shot('通过申请');
await dialog().getByLabel('级别').selectOption('viewer');
await dialog().getByRole('button', { name: '通过', exact: true }).click();
await dialog().waitFor({ state: 'detached' });
await page.locator('.record-row', { hasText: newName }).waitFor();
console.log('审批通过 ok');

// 点行打开右侧面板，自己的账号没有重置和停用
await page.locator('.record-row', { hasText: adminName }).click();
await page.locator('.detail-panel').waitFor();
if (await page.locator('.detail-panel').getByRole('button', { name: '停用' }).count()) fail('可以停用自己');
await page.getByRole('button', { name: '关闭详情' }).click();
await page.locator('.record-row', { hasText: newName }).click();
await page.locator('.detail-panel').getByRole('button', { name: '重置密码' }).waitFor();
await shot('账号面板');

// 改级别：选了先弹确认窗，取消不改，确认才改
const levelSelect = page.locator('.detail-panel').getByLabel('级别');
await levelSelect.selectOption('staff');
await dialog().getByRole('button', { name: '修改级别' }).waitFor();
await shot('改级别确认');
await dialog().getByRole('button', { name: '取消' }).click();
await dialog().waitFor({ state: 'detached' });
if ((await levelSelect.inputValue()) !== 'viewer') fail('取消后级别还是变了');
if (!(await page.locator('.record-row', { hasText: newName }).innerText()).includes('只读')) fail('取消后列表里的级别变了');
await levelSelect.selectOption('staff');
await dialog().getByRole('button', { name: '修改级别' }).click();
await dialog().waitFor({ state: 'detached' });
await page.locator('.record-row', { hasText: newName }).filter({ hasNotText: '只读' }).waitFor();
// 改回只读，后面的流程按只读账号检查
await levelSelect.selectOption('viewer');
await dialog().getByRole('button', { name: '修改级别' }).click();
await dialog().waitFor({ state: 'detached' });
await page.locator('.record-row', { hasText: newName }).filter({ hasText: '只读' }).waitFor();
console.log('改级别要确认 ok');
await page.getByRole('button', { name: '关闭详情' }).click();

// 删除账号：自己的账号没有“删除”；别的账号在“更多”里，停用排在删除前面，已停用的“更多”里只剩删除；
// 确认窗确认后列表里没有了。删的是这里新建的账号，不动种子账号
const panelMenu = (name) => page.locator('.detail-panel [role="menuitem"]', { hasText: name });
await page.locator('.record-row', { hasText: adminName }).click();
await page.locator('.detail-panel').waitFor();
if (await panelMenu('删除').count()) fail('自己的账号有“删除”');
await page.getByRole('button', { name: '关闭详情' }).click();
const doomed = '虚构待删员工';
await page.locator('main').getByRole('button', { name: '新建账号' }).click();
await dialog().locator('input').nth(0).fill(doomed);
await dialog().locator('input').nth(1).fill(newPassword);
await dialog().locator('select').selectOption('viewer');
await dialog().getByRole('button', { name: '新建账号' }).click();
await dialog().waitFor({ state: 'detached' });
await page.locator('.record-row', { hasText: doomed }).click();
const openPanelMore = async () => {
  await page.locator('.detail-panel summary', { hasText: '更多' }).click();
  await panelMenu('删除').waitFor();
};
await openPanelMore();
const items = await page.locator('.detail-panel [role="menuitem"]').allInnerTexts();
if (items.map((t) => t.trim()).join('、') !== '停用、删除') fail('正常账号“更多”里不是“停用、删除”：' + items.join('、'));
await shot('删除-更多菜单');
await panelMenu('停用').click();
await dialog().getByRole('button', { name: '停用' }).click();
await dialog().waitFor({ state: 'detached' });
await page.locator('.detail-panel').getByRole('button', { name: '启用' }).waitFor();
await openPanelMore();
if (await panelMenu('停用').count()) fail('已停用的账号“更多”里还有“停用”');
await panelMenu('删除').click();
await dialog().getByRole('heading', { name: '删除账号' }).waitFor();
// 等弹窗淡入完再截
await page.waitForTimeout(300);
await shot('删除-确认窗');
const confirmText = await dialog().innerText();
if (!confirmText.includes(doomed) || !confirmText.includes('不能恢复')) fail('删除确认窗没写清删谁、不能恢复：' + confirmText);
// 本机管理员删账号不用再输本人密码（从域名访问时要，见 flow-remote.mjs）
if (await dialog().getByLabel('输入本人密码确认删除').count()) fail('本机管理员删除账号的确认窗有本人密码栏');
await dialog().getByRole('button', { name: '删除账号', exact: true }).click();
const deleted = await notice(page, '已删除');
if (!deleted.includes('已删除 ' + doomed + '。')) fail('删除后的提示不对：' + deleted);
await dialog().waitFor({ state: 'detached' });
await page.locator('.record-row', { hasText: doomed }).waitFor({ state: 'detached' });
if (await page.locator('.detail-panel').count()) fail('删掉的账号详情还开着');
console.log('删除账号 ok');

// 数据管理：本机管理员从账号菜单直接打开数据管理大窗（不在本机的管理员才有“系统维护”）
await openMenu();
await menuItem('数据管理').click();
await dialog().getByRole('heading', { name: '业务数据管理' }).waitFor();
await shot('数据管理');
await dialog().getByRole('button', { name: '关闭窗口' }).click();
await dialog().waitFor({ state: 'detached' }).catch(() => {});
console.log('数据管理 ok');

// 切换账号：登录页列出这台设备用过的账号，不带密码
await switchAccount();
await card.getByText('选择账号').waitFor();
await shot('选择账号');
if ((await page.evaluate(() => location.hash)) !== '#dashboard') fail('切换后没有回到首页');
const stored = await page.evaluate(() => JSON.stringify(localStorage));
if (/Fictional-|password/i.test(stored)) fail('本地存储里有密码');
await card.getByRole('button', { name: '使用其他账号' }).click();
await fillLogin(newName, newPassword);
await page.locator('.shell').waitFor();
// 本机打开没有勾，登录 Cookie 照旧 8 小时
const plainHours = await sessionHours();
if (!(plainHours > 7 && plainHours <= 8)) fail('本机打开登录，登录 Cookie 不是 8 小时：' + plainHours);
const viewer = await page.locator('.oi-account').innerText();
if (!viewer.includes(newName) || !viewer.includes('只读')) fail('只读账号右上角显示不对：' + viewer);
await openMenu();
if (await menuItem('账号管理').count()) fail('只读账号看到了账号管理');
if (await menuItem('系统维护').count()) fail('只读账号看到了系统维护');
if (await menuItem('数据管理').count()) fail('只读账号看到了数据管理');
await page.keyboard.press('Escape');
await page.evaluate(() => (location.hash = '#accounts'));
await page.getByText('只有管理员能管理账号').waitFor();
console.log('切换账号和权限 ok');

// 修改密码弹窗：有底栏“取消”和“保存新密码”
await openMenu();
await menuItem('修改密码').click();
await dialog().getByRole('button', { name: '保存新密码' }).waitFor();
await shot('修改密码');
await dialog().getByRole('button', { name: '取消', exact: true }).click();
await dialog().waitFor({ state: 'detached' }).catch(() => {});

// 忘记密码
await openMenu();
await menuItem('退出登录').click();
await card.getByText('选择账号').waitFor();
await card.getByRole('button', { name: '忘记密码' }).click();
await shot('忘记密码');
await page.locator('.login-screen input').nth(0).fill(newName);
await card.getByRole('button', { name: '提交申请' }).click();
await card.getByText('请联系管理员').waitFor();
await card.getByRole('button', { name: '返回登录' }).click();

// 管理员重置密码：按钮叫“重置密码”，结果窗说生成了临时密码
await fillLogin(adminName, adminPassword);
await page.locator('.shell').waitFor();
await page.evaluate(() => (location.hash = '#accounts'));
await page.getByRole('heading', { name: '待处理' }).waitFor();
await page.locator('.accounts-section tr', { hasText: newName }).getByRole('button', { name: '重置密码' }).click();
await dialog().getByRole('button', { name: '重置密码' }).click();
await page.locator('.temp-password').waitFor();
await dialog().getByRole('heading', { name: '已生成临时密码' }).waitFor();
await shot('临时密码');
const temporary = (await page.locator('.temp-password').innerText()).trim();
if (!/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/.test(temporary)) fail('临时密码格式不对');
await dialog().getByRole('button', { name: '完成' }).click();
await page.getByRole('heading', { name: '待处理' }).waitFor({ state: 'detached' });

// 用临时密码登录：只能先改密码
await switchAccount();
await card.locator('.login-account', { hasText: newName }).click();
const prefilled = await page.locator('.login-screen input').nth(0).inputValue();
if (prefilled !== newName) fail('选账号后用户名没有带上');
await shot('已选账号');
await fillLogin(newName, temporary);
await card.getByRole('heading', { name: '先改密码' }).waitFor();
await shot('强制改密');
if (await page.locator('.shell').count()) fail('临时密码进了系统');
const forced = page.locator('.login-screen input');
await forced.nth(0).fill(temporary);
await forced.nth(1).fill(finalPassword);
await card.getByRole('button', { name: '保存并进入系统' }).click();
await page.locator('.shell').waitFor();
console.log('临时密码强制改密 ok');

// 未知 hash 自动修正为 #dashboard，后退不卡在未知 hash
await page.goto(BASE + '#orders');
await page.locator('.shell').waitFor();
await page.goto(BASE + '#不存在的页');
await page.locator('main').getByText('今日待办').first().waitFor();
await page.waitForTimeout(100);
if ((await page.evaluate(() => location.hash)) !== '#dashboard') {
  fail('未知 hash 未修正为 #dashboard：' + (await page.evaluate(() => location.hash)));
}
await page.goBack();
await page.waitForTimeout(100);
if ((await page.evaluate(() => location.hash)) !== '#orders') {
  fail('从修正后的 #dashboard 后退没有回到上一页 #orders：' + (await page.evaluate(() => location.hash)));
}
console.log('未知 hash 修正为 #dashboard ok');

// 跨标签页同步主题（第二个标签页不打开账号菜单、不刷新）
const tab2 = await context.newPage();
await tab2.goto(BASE + '#orders');
await tab2.locator('.shell').waitFor();
await openMenu();
const themeChoice = (target, name) => target.locator('.account-menu').getByRole('menuitemradio', { name, exact: true });
await themeChoice(page, '深色').click();
await tab2.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 3000 });
if ((await tab2.evaluate(() => document.documentElement.dataset.themePreference)) !== 'dark') {
  fail('第二个标签页未同步深色主题偏好');
}
if ((await themeChoice(page, '深色').getAttribute('aria-checked')) !== 'true') fail('点了“深色”，菜单里没有勾上它');
await themeChoice(page, '跟随系统').click();
await tab2.waitForFunction(() => document.documentElement.dataset.themePreference === 'system', null, { timeout: 3000 });
// 反过来：账号菜单一直开着的标签页，别的标签页换了外观，菜单里打勾的那项也要跟着变（存的键见 modules/core/web/theme.ts）
for (const [value, name] of [['dark', '深色'], ['system', '跟随系统']]) {
  await tab2.evaluate((theme) => localStorage.setItem('zhixu-erp.theme', theme), value);
  await page
    .waitForFunction(
      (n) => document.querySelector('.account-menu [role="menuitemradio"][aria-checked="true"]')?.textContent === n,
      name,
      { timeout: 3000 },
    )
    .catch(() => fail('别的标签页换成“' + name + '”后，开着的账号菜单里打勾的那项没有跟着变'));
}
await tab2.close();
console.log('跨标签页同步主题 ok');

// 移除用过的账号
await menuItem('退出登录').click();
await card.getByText('选择账号').waitFor();
await card.getByRole('button', { name: '从这台设备移除 ' + newName }).click();
if (await card.locator('.login-account', { hasText: newName }).count()) fail('移除账号没有生效');
await card.getByRole('button', { name: '从这台设备移除 ' + adminName }).click();
await page.locator('.login-screen input').nth(1).waitFor();
console.log('移除账号 ok');

// 深色
await page.emulateMedia({ colorScheme: 'dark' });
await page.reload();
await card.waitFor();
if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') fail('深色没有生效');
await shot('深色登录页');
await page.emulateMedia({ colorScheme: 'light' });

const real = [...new Set(consoleErrors)].filter((e) => !/status of (400|401|403|404|409|422|429|503)/.test(e));
if (real.length) fail('控制台报错 ' + real.join(' | ').slice(0, 300));
await context.close();

// 手机：登录页和底部弹出的账号菜单
const phone = await openChrome({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = phone.page;
const phoneShot = (label) => p.screenshot({ path: `${SP}/a${String(++shots).padStart(2, '0')}-手机${label}.png` });
await p.goto(BASE);
await p.locator('.login-card').waitFor();
await phoneShot('登录页');
const sizes = await p.evaluate(() => {
  const input = document.querySelector('.login-screen input');
  return { font: getComputedStyle(input).fontSize, height: input.getBoundingClientRect().height, wide: document.documentElement.scrollWidth };
});
if (sizes.font !== '16px') fail('手机输入框字号不是 16px，iPhone 会自动放大：' + sizes.font);
if (sizes.height < 44) fail('手机输入框太矮：' + sizes.height);
if (sizes.wide > 391) fail('手机登录页超出屏幕：' + sizes.wide);
if (await keepBox(p).count()) fail('手机本机打开的登录页不该有“自动登录”的勾');
await p.locator('.login-screen input').nth(0).fill(adminName);
await p.locator('.login-screen input').nth(1).fill(adminPassword);
await p.locator('.login-screen input').nth(1).press('Enter');
await p.locator('.shell').waitFor();
await p.locator('.oi-account').tap();
await p.locator('.account-menu').waitFor();
await phoneShot('账号菜单');
const sheet = await p.locator('.account-menu').boundingBox();
if (!sheet || sheet.width < 389 || Math.abs(sheet.y + sheet.height - 844) > 1) fail('手机账号菜单没有贴底：' + JSON.stringify(sheet));
const mobileTheme = await p.evaluate(() => {
  const label = document.querySelector('.account-menu-theme');
  const choices = [...document.querySelectorAll('.account-menu [role="menuitemradio"]')];
  return {
    choices: choices.map((c) => c.textContent),
    heights: choices.map((c) => Math.round(c.getBoundingClientRect().height)),
    labelHeight: label ? Math.round(label.getBoundingClientRect().height) : 999,
  };
});
if (mobileTheme.choices.join('、') !== '跟随系统、浅色、深色') fail('手机账号菜单里的外观选项不对：' + JSON.stringify(mobileTheme));
if (mobileTheme.heights.some((h) => h < 44)) fail('手机账号菜单的外观选项太矮，不好点：' + JSON.stringify(mobileTheme));
if (mobileTheme.labelHeight > 28) fail('手机账号菜单“外观”标签被挤换行：' + mobileTheme.labelHeight);
const phoneChoice = (name) => p.locator('.account-menu').getByRole('menuitemradio', { name, exact: true });
await phoneChoice('深色').tap();
if ((await p.evaluate(() => document.documentElement.dataset.theme)) !== 'dark') fail('手机账号菜单切换深色模式未生效');
await phoneChoice('浅色').tap();
if ((await p.evaluate(() => document.documentElement.dataset.theme)) !== 'light') fail('手机账号菜单切回浅色模式未生效');
await p.locator('.account-menu-backdrop').tap({ position: { x: 200, y: 100 } });
await p.evaluate(() => (location.hash = '#accounts'));
await p.locator('.accounts-page').waitFor();
await p.waitForTimeout(400);
await phoneShot('账号管理');
const over = await p.evaluate(() => document.documentElement.scrollWidth);
if (over > 391) fail('手机账号管理超出屏幕：' + over);
// 手机上的删除：“更多”菜单和确认窗都在屏幕里；只看不删，点取消（种子账号其他流程还要用）
await p.locator('.record-row', { hasText: '虚构业务员' }).tap();
await p.locator('.detail-panel summary', { hasText: '更多' }).tap();
await p.locator('.detail-panel [role="menuitem"]', { hasText: '删除' }).waitFor();
await phoneShot('删除-更多菜单');
await p.locator('.detail-panel [role="menuitem"]', { hasText: '删除' }).tap();
const phoneDialog = p.locator('[role="dialog"][aria-modal="true"]').last();
await phoneDialog.getByRole('heading', { name: '删除账号' }).waitFor();
await phoneShot('删除-确认窗');
const confirmBox = await phoneDialog.boundingBox();
if (!confirmBox || confirmBox.x < 0 || confirmBox.x + confirmBox.width > 391) fail('手机删除确认窗超出屏幕：' + JSON.stringify(confirmBox));
await phoneDialog.getByRole('button', { name: '取消', exact: true }).tap();
await phoneDialog.waitFor({ state: 'detached' });
await p.getByRole('button', { name: '关闭详情' }).tap();
console.log('手机删除账号的菜单和确认窗 ok');
await p.locator('.oi-account').tap();
await p.locator('.account-menu').waitFor();
await p.locator('.account-menu-backdrop').tap({ position: { x: 200, y: 100 } });
await p.waitForTimeout(200);
if (await p.locator('.account-menu').count()) fail('点遮罩没有关掉账号菜单');
else console.log('手机账号菜单 ok');
const phoneErrors = [...new Set(phone.consoleErrors)].filter((e) => !/status of (401|403|404|422|503)/.test(e));
if (phoneErrors.length) fail('手机控制台报错 ' + phoneErrors.join(' | ').slice(0, 300));
await phone.context.close();

// 从域名打开：有“N 天内自动登录”的勾，默认不勾，和输入框、按钮左边齐、上下不挤；勾上登录，登录 Cookie 管 N 天；
// 退出后再打开不勾，不勾登录的照旧 8 小时。没有勾就报错，后面几条没法查。
const domain = await openChrome({ width: 1440, height: 900 });
const d = domain.page;
await d.goto(DOMAIN);
await d.locator('.login-card').waitFor();
if (!(await keepBox(d).count())) fail('从域名打开的登录页没有“自动登录”的勾');
else {
  if (await keepBox(d).isChecked()) fail('“自动登录”默认就勾上了');
  const domainGaps = await loginGaps(d);
  if (!(domainGaps.fieldToKeep >= 12)) fail('密码框和“自动登录”那一行太挤 ' + domainGaps.fieldToKeep);
  if (!(domainGaps.keepToButton >= 12)) fail('“自动登录”那一行和登录按钮太挤 ' + domainGaps.keepToButton);
  const offset = await keepOffset(d);
  if (!(offset < 1)) fail('“自动登录”的勾和输入框、按钮左边不齐 ' + offset);
  const keepDays = Number(/(\d+) 天内自动登录/.exec(await d.locator('.login-card .login-keep').innerText())?.[1]);
  await keepBox(d).check();
  const keptLogin = d.waitForRequest((r) => r.url().endsWith('/api/auth/login'));
  await fillLogin(adminName, adminPassword, d);
  if ((await keptLogin).postDataJSON().keepSignedIn !== true) fail('勾了“自动登录”，登录请求没带上');
  await d.locator('.shell').waitFor();
  const kept = await sessionHours(domain.context);
  if (!(kept > keepDays * 24 - 1 && kept <= keepDays * 24)) fail(`勾了“${keepDays} 天内自动登录”，登录 Cookie 不是 ${keepDays} 天：${kept} 小时`);
  await d.locator('.oi-account').click();
  await d.locator('.account-menu').getByRole('menuitem', { name: '退出登录' }).click();
  await d.locator('.login-card .login-account', { hasText: adminName }).click();
  if (await keepBox(d).isChecked()) fail('上次勾过“自动登录”，这次打开又是勾上的');
  await fillLogin(adminName, adminPassword, d);
  await d.locator('.shell').waitFor();
  const domainPlain = await sessionHours(domain.context);
  if (!(domainPlain > 7 && domainPlain <= 8)) fail('没勾“自动登录”，登录 Cookie 不是 8 小时：' + domainPlain);
  console.log('从域名打开的自动登录 ok');
}
await domain.context.close();
const domainPhone = await openChrome({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await domainPhone.page.goto(DOMAIN);
await domainPhone.page.locator('.login-card').waitFor();
if (!(await keepBox(domainPhone.page).count())) fail('手机从域名打开的登录页没有“自动登录”的勾');
else {
  const phoneOffset = await keepOffset(domainPhone.page);
  if (!(phoneOffset < 1)) fail('手机上“自动登录”的勾和输入框、按钮左边不齐 ' + phoneOffset);
}
await domainPhone.context.close();
