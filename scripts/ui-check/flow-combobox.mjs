// 可搜索下拉（modules/core/web/Combobox.tsx、menus.css）各行排得齐：电脑宽度和手机宽度（375）各开两个带说明的下拉，
// 新订单明细的产品（放在明细表格子里，列表最窄）和新建采购明细的库存品。查：各行一样高；名称、说明各只占一行；
// 电脑上说明贴右（右边界一样）、手机上说明在名称下面且和名称左边对齐；列表不横向超出；字体是正文字体（不跟格子换成数据字体）。
// 只开窗口看，不保存。虚构数据。
import { BASE, SP, checkConsole, dialogOf, fail, login, ok, openChrome, step } from './lib.mjs';

const WIDTHS = [
  { name: '电脑', device: { width: 1440, height: 900 } },
  { name: '手机', phone: true, device: { width: 375, height: 812, deviceScaleFactor: 2, isMobile: true, hasTouch: true } },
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
  checkConsole(consoleErrors);
  await context.close();
}
