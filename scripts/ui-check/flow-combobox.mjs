// 可搜索下拉（modules/core/web/Combobox.tsx、menus.css）各行排得齐：电脑宽度和手机宽度（375）各开两个带说明的下拉，
// 新订单明细的产品（放在明细表格子里，列表最窄）和新建采购明细的库存品。查：各行一样高；名称、说明各只占一行；
// 电脑上说明贴右（右边界一样）、手机上说明在名称下面且和名称左边对齐；列表不横向超出；字体是正文字体（不跟格子换成数据字体）。
// 当前值：库存出入库窗的关联订单（三十来张订单，要滚动）先选正中那项，再打开要指着它、滚得到、带勾，上下键从它走，
// 没选时指着第一项，打了字指着第一条匹配。电脑、深色电脑、手机、深色手机各走一遍。只开窗口看，不保存。虚构数据。
import { BASE, SP, checkConsole, dialogOf, fail, login, ok, openChrome, step } from './lib.mjs';

const WIDTHS = [
  { name: '电脑', device: { width: 1440, height: 900 } },
  { name: '深色电脑', device: { width: 1440, height: 900, colorScheme: 'dark' } },
  { name: '手机', phone: true, device: { width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
  { name: '深色手机', phone: true, device: { width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: 'dark' } },
];
const PICKERS = [
  { name: '新订单产品', hash: '#orders?create=1', field: '第 1 行产品' },
  { name: '采购明细库存品', hash: '#purchases?create=1', field: '采购明细1 库存品' },
];

/** 量开着的下拉：每行的高、名称和说明的位置（相对这一行）、是不是一行字，列表横向超出没有，字体对不对 */
const measure = (page) =>
  page.evaluate(() => {
    const list = document.querySelector('.combobox-list');
    const oneLine = (el) => el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).fontSize) * 2;
    const rows = [...list.querySelectorAll('li[role="option"]')].map((li) => {
      const r = li.getBoundingClientRect(),
        label = li.querySelector('span'),
        hint = li.querySelector('small');
      const at = (el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left - r.left, right: r.right - b.right, top: b.top - r.top, bottom: b.bottom - r.top, oneLine: oneLine(el) };
      };
      return { text: li.textContent, height: r.height, label: at(label), hint: hint && at(hint) };
    });
    return {
      rows,
      overflow: list.scrollWidth - list.clientWidth,
      font: getComputedStyle(list.querySelector('li')).fontFamily,
      bodyFont: getComputedStyle(document.body).fontFamily,
    };
  });

/** 照量到的找毛病，一条一句 */
function problems({ rows, overflow, font, bodyFont }, phone) {
  const out = [];
  const hinted = rows.filter((r) => r.hint);
  if (!hinted.length) return ['没有一项带说明，量不出第二列'];
  const spread = (values) => Math.max(...values) - Math.min(...values);
  if (spread(rows.map((r) => r.height)) > 0.5) out.push('各行不一样高：' + [...new Set(rows.map((r) => r.height))].join('、'));
  const wrapped = rows.filter((r) => !r.label.oneLine || (r.hint && !r.hint.oneLine));
  if (wrapped.length) out.push('名称或说明折成了两行：' + wrapped.map((r) => r.text).join('、'));
  if (spread(rows.map((r) => r.label.left)) > 1) out.push('名称左边没对齐');
  if (phone) {
    const off = hinted.filter((r) => Math.abs(r.hint.left - r.label.left) > 1 || r.hint.top < r.label.bottom - 1);
    if (off.length) out.push('手机上说明没在名称下面、和名称左对齐：' + off.map((r) => r.text).join('、'));
  } else if (spread(hinted.map((r) => r.hint.right)) > 1) out.push('电脑上说明没有一律贴右：' + hinted.map((r) => Math.round(r.hint.right)).join('、'));
  if (overflow > 1) out.push('列表横向超出 ' + overflow + 'px');
  if (font !== bodyFont) out.push('下拉字体不是正文字体：' + font);
  return out;
}

/** 开着的下拉里：指着第几项（aria-activedescendant）、哪几项标了当前值（读屏的 aria-selected 和看得见的勾）、指着的那项在不在列表能看见的那段 */
const pointed = (page) =>
  page.evaluate(() => {
    const list = document.querySelector('.combobox-list');
    const items = [...list.querySelectorAll('li[role="option"]')];
    const id = document.activeElement?.getAttribute('aria-activedescendant');
    const active = id ? document.getElementById(id) : null;
    const box = list.getBoundingClientRect(),
      at = active?.getBoundingClientRect();
    const inner = { top: box.top + list.clientTop, bottom: box.top + list.clientTop + list.clientHeight };
    const which = (test) => items.flatMap((li, i) => (test(li) ? [i] : []));
    const mark = (li) => li.querySelector('.combobox-check');
    return {
      index: items.indexOf(active),
      count: items.length,
      label: active?.querySelector('span')?.textContent ?? '',
      highlighted: which((li) => li.classList.contains('active')),
      selected: which((li) => li.getAttribute('aria-selected') === 'true'),
      marked: which((li) => mark(li) && mark(li).getBoundingClientRect().width > 0),
      visible: !!at && at.top >= inner.top - 1 && at.bottom <= inner.bottom + 1,
      scrolls: list.scrollHeight > list.clientHeight + 1,
    };
  });

/** 打开库存出入库窗：库存页第一行的详情里点“出入库 / 盘点” */
async function openMovement(page) {
  await page.goto(BASE + '#warehouse');
  await page.locator('main tbody tr').first().click();
  const panel = page.locator('.detail-panel');
  await panel.waitFor();
  const direct = panel.getByRole('button', { name: '出入库 / 盘点', exact: true });
  if (await direct.count()) await direct.first().click();
  else {
    await panel.locator('summary', { hasText: '更多' }).first().click();
    await panel.locator('details[open]').getByRole('menuitem', { name: '出入库 / 盘点', exact: true }).first().click();
  }
  const box = dialogOf(page).getByRole('combobox', { name: '关联订单' });
  await box.waitFor();
  return box;
}

/** 当前值在长列表中间：打开指着它、滚得到、带勾，上下键从它走；没选时指着第一项；打了字指着第一条匹配 */
async function currentValue(page, where) {
  const box = await openMovement(page);
  const out = [];
  await box.click();
  await page.locator('.combobox-list li[role="option"]').nth(5).waitFor();
  let seen = await pointed(page);
  // 没选订单时当前值是“不关联”那一项（第一项）
  if (seen.index !== 0 || seen.highlighted.join() !== '0') out.push('没选时没指着第一项：' + JSON.stringify(seen));
  const target = Math.floor(seen.count / 2);
  for (let i = 0; i < target; i++) await box.press('ArrowDown');
  await box.press('Enter');
  const chosen = await box.inputValue();
  await box.click();
  await page.locator('.combobox-list').waitFor();
  seen = await pointed(page);
  if (seen.label !== chosen || seen.index !== target) out.push('打开时没指着当前值 ' + chosen + '：指着第 ' + seen.index + ' 项 ' + seen.label);
  if (seen.selected.join() !== String(target) || seen.marked.join() !== String(target))
    out.push('当前值的标记不对：aria-selected ' + seen.selected.join() + '，带勾的 ' + seen.marked.join());
  if (!seen.scrolls) out.push('列表不用滚，量不出滚到当前值');
  if (!seen.visible) out.push('当前值不在列表能看见的那段');
  const looks = problems(await measure(page), where.includes('手机'));
  if (looks.length) out.push('带勾以后没排齐：' + looks.join('；'));
  await page.screenshot({ path: `${SP}/cb-${where}-当前值.png` });
  await box.press('ArrowDown');
  const down = await pointed(page);
  await page.screenshot({ path: `${SP}/cb-${where}-下键.png` });
  await box.press('ArrowUp');
  await box.press('ArrowUp');
  const up = await pointed(page);
  if (down.index !== target + 1 || up.index !== target - 1)
    out.push('上下键没从当前值走：下键到第 ' + down.index + ' 项、再上两下到第 ' + up.index + ' 项（当前值第 ' + target + ' 项）');
  if (!up.visible) out.push('上下键走到的那项不在能看见的那段');
  await box.press('Escape');
  await box.click();
  await page.locator('.combobox-list').waitFor();
  if ((await pointed(page)).index !== target) out.push('收起再打开没回到当前值');
  await box.pressSequentially('虚构', { delay: 30 });
  await page.waitForTimeout(100);
  const typed = await pointed(page);
  if (typed.index !== 0 || typed.highlighted.join() !== '0') out.push('打了字没指着第一条匹配：第 ' + typed.index + ' 项');
  await box.press('Escape');
  if (out.length) fail(where + '下拉当前值：' + out.join('；'));
  else ok(where + '下拉打开指着当前值 ' + chosen + '（第 ' + target + ' 项，滚到能看见、带勾），上下键从它走，打字指着第一条匹配');
}

for (const width of WIDTHS) {
  const { context, page, consoleErrors } = await openChrome(width.device);
  await login(page);
  for (const picker of PICKERS) {
    const where = width.name + picker.name;
    await step(page, where, async () => {
      await page.goto(BASE + picker.hash);
      const box = dialogOf(page).getByRole('combobox', { name: picker.field }).first();
      await box.click();
      await page.locator('.combobox-list li[role="option"] small').first().waitFor();
      const found = problems(await measure(page), width.phone);
      await page.screenshot({ path: `${SP}/cb-${where}.png` });
      if (found.length) fail(where + '下拉没排齐：' + found.join('；'));
      else ok(where + '下拉各行一样高、第二列对齐');
      await page.keyboard.press('Escape');
    });
  }
  await step(page, width.name + '当前值', () => currentValue(page, width.name));
  checkConsole(consoleErrors);
  await context.close();
}
