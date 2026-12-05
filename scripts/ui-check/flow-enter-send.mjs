// 助手输入框的回车：电脑上回车发送、Shift+回车换行；输入法选字中的回车、空内容的回车都不发送也不换行；
// 手机宽度回车换行、提示文字不写“回车发送”。
// 发送那一排（加号、输入框、话筒、思考档位、发送）：输入框默认一行，五样一样高、顶边底边对齐；提示字一行放得下
// （电脑另量停靠最窄的 380 宽和浮动窗口最窄的 350 宽）；输了三行字输入框长高、另外四样贴底；发送后缩回一行。
// 待发附件区三份附件整张显示、文件名对齐、说明不截半行；附件预览不露英文类型、PDF 100% 不超出预览区。
// 助手回答用 server.mts 的模型替身，虚构数据。
import { checkConsole, fail, go, login, ok, openAssistant, openChrome } from './lib.mjs';

const ANSWER = '虚构回答：收到回车发送的消息。';

/** 发送那一排五样的上下边和高度，加上输入框提示字的宽度和输入框里能放字的宽度 */
const measureRow = (page) =>
  page.evaluate(() => {
    const form = document.querySelector('[data-global-assistant] .ga-compose');
    const box = form.querySelector('textarea');
    const style = getComputedStyle(box);
    const pen = document.createElement('canvas').getContext('2d');
    pen.font = style.fontSize + ' ' + style.fontFamily;
    return {
      items: [...form.children]
        .filter((el) => el.type !== 'file')
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { name: el.getAttribute('aria-label') || el.className, top: r.top, bottom: r.bottom, height: r.height };
        }),
      hintWidth: pen.measureText(box.placeholder).width,
      room: box.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
    };
  });
const near = (a, b) => Math.abs(a - b) < 0.5;
/** 最多等几帧（约 2 秒）发送那一排停下来 */
const SETTLE_FRAMES = 120;

/**
 * 等发送那一排停下来再量：输入框按内容、按宽度重设高度要到下一次排版时才做完（ComposerInput.tsx 的 ResizeObserver；
 * 刚打开时面板还没撑开，先按窄宽度量出好几行高，排版后才缩回一行），连着三帧输入框和面板的大小不变才算停下。
 * 一直在变（超过 SETTLE_FRAMES 帧）报错，不硬量。
 */
async function rowSettled(page, tag) {
  const settled = await page.evaluate(
    (limit) =>
      new Promise((done) => {
        const size = () => {
          const box = document.querySelector('[data-global-assistant] .ga-compose textarea')?.getBoundingClientRect();
          const panel = document.querySelector('[data-global-assistant] .ga-panel')?.getBoundingClientRect();
          return [box?.width, box?.height, panel?.width].join('×');
        };
        let last = size(),
          same = 0,
          frames = 0;
        const tick = () => {
          const now = size();
          same = now === last ? same + 1 : 0;
          last = now;
          if (same >= 3) return done(true);
          if (++frames > limit) return done(false);
          window.requestAnimationFrame(tick);
        };
        window.requestAnimationFrame(tick);
      }),
    SETTLE_FRAMES,
  );
  if (!settled) fail(tag + '发送那一排 ' + SETTLE_FRAMES + ' 帧里一直在变，没停下来');
}

/** 空着时五样一样高、顶边底边对齐，提示字一行放得下；返回一行的高度 */
async function rowAligned(page, tag) {
  await rowSettled(page, tag);
  const { items, hintWidth, room } = await measureRow(page);
  const [first] = items;
  const off = items.filter((i) => !near(i.top, first.top) || !near(i.bottom, first.bottom) || !near(i.height, first.height));
  if (items.length !== 5 || off.length) fail(tag + '发送那一排五样没对齐：' + JSON.stringify(items.map((i) => [i.name, Math.round(i.top), Math.round(i.bottom)])));
  else ok(tag + '发送那一排五样都是 ' + first.height + ' 高、顶边底边对齐');
  if (hintWidth > room) fail(tag + '提示字一行放不下：要 ' + Math.ceil(hintWidth) + '，只有 ' + Math.floor(room));
  else ok(tag + '提示字一行放得下（' + Math.ceil(hintWidth) + ' / ' + Math.floor(room) + '）');
  return first.height;
}

/** 输了三行字输入框长高，另外四样不变、贴底；清空后缩回一行 */
async function rowGrows(page, tag, box, row) {
  await box.fill('虚构一\n虚构二\n虚构三');
  await rowSettled(page, tag + '三行字时');
  const { items } = await measureRow(page);
  const input = items.find((i) => i.name === '给小甬小勒的消息');
  const others = items.filter((i) => i !== input);
  if (!(input.height > row * 1.5) || others.some((i) => !near(i.height, row) || !near(i.bottom, input.bottom)))
    fail(tag + '三行字时输入框没长高或另外四样没贴底：' + JSON.stringify(items.map((i) => [i.name, Math.round(i.top), Math.round(i.bottom)])));
  else ok(tag + '三行字输入框长到 ' + input.height + '，另外四样贴底');
  await box.fill('');
  await rowShrunk(page, tag + '清空后', row);
}

async function rowShrunk(page, tag, row) {
  await rowSettled(page, tag);
  const { items } = await measureRow(page);
  const input = items.find((i) => i.name === '给小甬小勒的消息');
  if (!near(input.height, row)) fail(tag + '输入框没缩回一行：' + input.height);
  else ok(tag + '输入框缩回一行');
}

/** 电脑上停靠最窄的时候（屏幕够宽、推开页面的停靠是 380 宽）：五样还对齐，提示字还放得下 */
async function narrowestDock() {
  const { context, page, consoleErrors } = await openChrome({ width: 1920, height: 1000 });
  await login(page);
  await openAssistant(page);
  const width = await page.locator('[data-global-assistant] .ga-panel').evaluate((p) => p.getBoundingClientRect().width);
  if (Math.round(width) !== 380) fail('1920 宽屏上停靠的助手面板不是 380 宽：' + width);
  await rowAligned(page, '电脑停靠最窄：');
  checkConsole(consoleErrors);
  await context.close();
}

/** 浮动窗口最窄（floating-assistant.ts 的 floatingMinWidth）：以前存下的更窄宽度打开时夹到下限，往里拖也拖不窄；提示字不被截、五样对齐 */
async function narrowestFloating() {
  const { context, page, consoleErrors } = await openChrome({ width: 1440, height: 900 });
  await context.addInitScript(() => {
    localStorage.setItem('erp-assistant-panel-mode-v1', 'floating');
    localStorage.setItem('erp-assistant-size-v1', JSON.stringify({ width: 260, height: 600 }));
  });
  await login(page);
  await openAssistant(page);
  const panel = page.locator('[data-global-assistant] .ga-panel');
  const width = async () => Math.round((await panel.boundingBox()).width);
  if ((await width()) !== 350) fail('浮动窗口存着 260 宽，打开时没夹到 350：' + (await width()));
  // 抓住左边的把手往右拖 200，宽度不该小于下限
  const grip = await panel.locator('.ga-resize-w').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 200, grip.y + grip.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  if ((await width()) !== 350) fail('浮动窗口往里拖到了 350 以下：' + (await width()));
  else ok('浮动窗口最窄 350（存着的更窄宽度夹回来，拖也拖不窄）');
  await rowAligned(page, '浮动窗口最窄：');
  checkConsole(consoleErrors);
  await context.close();
}

/** 手写一页 A4 的 PDF（一行英文，不嵌字体） */
function onePagePdf() {
  const text = 'BT /F1 28 Tf 60 700 Td (Fictional page) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [4 0 R] /Count 1 >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents 5 0 R >>',
    `<< /Length ${text.length} >>\nstream\n${text}\nendstream`,
  ];
  let out = '%PDF-1.4\n';
  const offsets = objects.map((o, i) => {
    const at = out.length;
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return at;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

/**
 * 待发附件区放三份附件：三张卡片整张看得到、文件名左边对齐、下面的说明不被截半行、发送那一排仍对齐；
 * 点开 PDF 预览：标题下写“PDF”不写英文类型，打开时“适合窗口”、整页纸面宽高都在预览区里。
 */
async function attachmentsFit(page, tag) {
  const panel = page.locator('[data-global-assistant] .ga-panel');
  await panel.locator('input[type=file]').setInputFiles([
    { name: '虚构图片.png', mimeType: 'image/png', buffer: PNG },
    { name: '虚构单据.pdf', mimeType: 'application/pdf', buffer: onePagePdf() },
    { name: '虚构说明.txt', mimeType: 'text/plain', buffer: Buffer.from('虚构说明') },
  ]);
  await page.waitForFunction(() => document.querySelectorAll('.ga-pending-attachments .ga-attachment-open:not(:disabled)').length === 3, null, { timeout: 15000 });
  const tray = await page.evaluate(() => {
    const box = document.querySelector('.ga-pending-attachments');
    return {
      clipped: box.scrollHeight > box.clientHeight + 1,
      lefts: [...box.querySelectorAll('.ga-attachment-open strong')].map((s) => Math.round(s.getBoundingClientRect().left)),
      notes: [...document.querySelectorAll('[data-global-assistant] .ga-file-context')].filter((n) => n.scrollHeight > n.clientHeight + 1).length,
    };
  });
  if (tray.clipped) fail(tag + '三份待发附件没有整张显示出来（要滚动）');
  else ok(tag + '三份待发附件整张显示');
  if (new Set(tray.lefts).size !== 1) fail(tag + '待发附件的文件名左边不齐：' + tray.lefts.join('、'));
  if (tray.notes) fail(tag + '附件说明被截住了');
  await rowAligned(page, tag + '带附件时');
  await panel.getByRole('button', { name: '预览附件 虚构单据.pdf' }).click();
  const preview = page.locator('.ga-preview');
  await preview.locator('canvas').waitFor();
  // 量出预览区和这一页的大小后才按倍数画（百分比从“…”变成数字）；画布没画时是默认的 300×150
  await page.waitForFunction(() => /%$/.test(document.querySelector('.ga-preview-controls span')?.textContent ?? ''), null, { timeout: 10000 });
  await page.waitForTimeout(500);
  const view = await preview.evaluate((dialog) => {
    const box = dialog.querySelector('.ga-preview-content');
    const style = getComputedStyle(box);
    const b = box.getBoundingClientRect(),
      c = dialog.querySelector('canvas').getBoundingClientRect();
    return {
      kind: dialog.querySelector('header small').textContent,
      zoom: dialog.querySelector('.ga-preview-controls span').textContent,
      fitted: dialog.querySelector('.ga-preview-controls [aria-pressed="true"]')?.textContent,
      inside:
        c.left >= b.left + parseFloat(style.paddingLeft) - 0.5 &&
        c.right <= b.right - parseFloat(style.paddingRight) + 0.5 &&
        c.top >= b.top + parseFloat(style.paddingTop) - 0.5 &&
        c.bottom <= b.bottom - parseFloat(style.paddingBottom) + 0.5,
    };
  });
  if (/[a-z]+\/[a-z]/i.test(view.kind) || !/PDF/.test(view.kind)) fail(tag + '附件预览标题下的种类不对：' + view.kind);
  else ok(tag + '附件预览标题下写：' + view.kind);
  if (view.fitted !== '适合窗口' || !view.inside) fail(tag + 'PDF 打开时（' + view.zoom + '，' + (view.fitted || '没有适合窗口') + '）纸面超出了预览区');
  else ok(tag + 'PDF 打开时适合窗口（' + view.zoom + '），整页在预览区里');
  await preview.getByRole('button', { name: '关闭附件预览' }).click();
}

async function walk({ tag, chrome, mobile }) {
  const { context, page, consoleErrors } = await openChrome(chrome);
  await login(page);
  await page.evaluate(async (message) => fetch('/__ui-check/replies', { method: 'POST', body: JSON.stringify([{ message, toolCalls: [] }]) }), ANSWER);
  if (mobile) await go(page, '#dashboard');
  const box = await openAssistant(page, { mobile });
  const panel = page.locator('.ga-panel');
  // 开新会话，回答好认
  const fresh = panel.getByRole('button', { name: '新会话' });
  if (await fresh.isEnabled()) await fresh.click();
  // 发没发出去按发消息的请求数（助手的 …/threads/编号/chat）算：页面上的消息条数会被晚一步读出来的旧会话带偏
  let sent = 0;
  page.on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/chat')) sent++;
  });
  const sentSince = async () => sent;
  const hint = (await box.getAttribute('placeholder')) ?? '';
  const row = await rowAligned(page, tag);
  await rowGrows(page, tag, box, row);

  if (mobile) {
    if (/回车发送/.test(hint)) fail(tag + '手机的提示文字不该写回车发送：' + hint);
    await box.fill('第一行');
    await box.press('Enter');
    await box.pressSequentially('第二行');
    await page.waitForTimeout(300);
    if ((await box.inputValue()) !== '第一行\n第二行' || (await sentSince()) !== 0) fail(tag + '手机上回车应换行、不发送：' + JSON.stringify(await box.inputValue()));
    else ok(tag + '回车换行，没发送');
    await box.fill('');
    await attachmentsFit(page, tag);
    checkConsole(consoleErrors);
    return context.close();
  }

  // 提示字只放得下“回车发送”，怎么换行在悬停提示里
  const title = (await box.getAttribute('title')) ?? '';
  if (!/回车发送/.test(hint) || !/Shift\+回车换行/.test(title)) fail(tag + '提示文字没写怎么发送和换行：' + hint + ' / ' + title);
  // 空着、只有空格时回车：不发送，也不换行
  await box.focus();
  await box.press('Enter');
  await box.fill('   ');
  await box.press('Enter');
  await page.waitForTimeout(300);
  if ((await box.inputValue()) !== '   ' || (await sentSince()) !== 0) fail(tag + '没内容时回车应什么都不做：' + JSON.stringify(await box.inputValue()));
  else ok(tag + '没内容时回车什么都不做（不发送、不换行）');
  // Shift+回车换行，没发出去
  await box.fill('第一行');
  await box.press('Shift+Enter');
  await box.pressSequentially('第二行');
  await page.waitForTimeout(300);
  if ((await box.inputValue()) !== '第一行\n第二行' || (await sentSince()) !== 0) fail(tag + 'Shift+回车应换行、不发送：' + JSON.stringify(await box.inputValue()));
  else ok(tag + 'Shift+回车换行，没发送');
  // 输入法选字中的回车（isComposing）：不发送，也不拦浏览器的上屏
  const prevented = await box.evaluate((el) => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
    el.dispatchEvent(event);
    return event.defaultPrevented;
  });
  await page.waitForTimeout(300);
  if (prevented || (await sentSince()) !== 0 || (await box.inputValue()) !== '第一行\n第二行') fail(tag + '输入法选字时回车不该发送或被拦下');
  else ok(tag + '输入法选字时回车不发送');
  // 单按回车：发出去，输入框清空，收到回答
  await box.press('Enter');
  await panel.locator('.ga-message.ga-assistant .ga-text', { hasText: ANSWER }).last().waitFor({ timeout: 15000 }).catch(() => fail(tag + '回车后没等到回答'));
  if ((await sentSince()) !== 1 || (await box.inputValue()) !== '') fail(tag + '回车应发出 1 条并清空输入框：' + (await sentSince()) + ' 条，' + JSON.stringify(await box.inputValue()));
  else ok(tag + '回车发送，输入框清空');
  await rowShrunk(page, tag + '发送后', row);
  await attachmentsFit(page, tag);
  checkConsole(consoleErrors);
  await context.close();
}

await walk({ tag: '电脑', chrome: { width: 1440, height: 900 } });
await narrowestDock();
await narrowestFloating();
await walk({ tag: '手机', chrome: { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, mobile: true });
