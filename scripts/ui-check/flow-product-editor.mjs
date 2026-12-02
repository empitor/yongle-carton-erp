// 产品编辑窗里要等读回来才定下的几种样子（渲染测试 modules/sales/tests/product-editor.test.ts 只看得到读回来之前的）：
// 所属客户：下过单、定了客户的锁定并写明原因；没下过单的能选；读产品详情失败的锁定、说清读失败。
// 同名产品：保存被拦后窗口里写出已有的同名产品、按钮换成“是另一个产品，保存”，再改名称换回“保存产品”。
// 不改已有产品：自己用接口建一个没下过单、不指定客户的产品当“能选”和“同名”的对象，同名那次不保存。
import { BASE, SP, call, dialogOf, fail, login, ok, openChrome, step as stepOn } from './lib.mjs';
const { context, page, consoleErrors } = await openChrome({ width: 1440, height: 900 });
const dialog = () => dialogOf(page);
const step = (name, fn) => stepOn(page, name, fn);
let shots = 0;
const shot = (label) => page.screenshot({ path: `${SP}/pe${String(++shots).padStart(2, '0')}-${label}.png` });
const api = (path) => page.evaluate(async (p) => (await fetch(p)).json(), path);
// 和 modules/sales/shared/product-details.ts 的 PRODUCT_CUSTOMER_LOCKED、modules/sales/web/ProductEditor.tsx 的说明同一句
const LOCKED = '这个产品已经下过单，不能更改所属客户；要给别的客户用请新建一份。';
const FREE = '填了客户只出现在该客户的订单里；留空所有客户订单都能选。';
const READ_FAILED = '未能确认产品是否下过单，已锁定所属客户，刷新后重试。';
const CHECKING = '正在核对产品是否下过单';
await login(page);

/** 打开这个产品的详情，等打开编辑窗的按钮出来（资料不全的产品叫“补全资料”） */
async function openDetail(id) {
  // 先回列表再点开：地址和上一步一样时 goto 不会再打开详情
  await page.goto(BASE + '#products');
  await page.goto(BASE + '#products?record=' + id);
  const edit = page.locator('.detail-panel').getByRole('button', { name: /^(编辑|补全资料)$/ });
  await edit.waitFor();
  return edit;
}
/** 所属客户那一格：只读时写的是谁、有没有能选的下拉、说明、读失败的红字 */
async function owner() {
  const field = dialog().locator('label.form-field', { has: page.locator('.form-field-label', { hasText: /^客户$/ }) });
  const fixed = field.locator('output[aria-label="所属客户"]');
  const combo = field.getByRole('combobox', { name: '所属客户' });
  return {
    fixed: (await fixed.count()) ? (await fixed.innerText()).trim() : null,
    choosable: (await combo.count()) > 0 && (await combo.isEnabled()),
    hint: (await field.locator('.form-field-hint').innerText()).trim(),
    error: (await field.locator('.form-message').allInnerTexts()).join(' ').trim(),
  };
}
const waitChecked = () => dialog().getByText(CHECKING).waitFor({ state: 'detached' });
const cancel = async () => {
  await dialog().getByRole('button', { name: '取消', exact: true }).click();
  await dialog().waitFor({ state: 'detached' });
};

await step('所属客户锁定', async () => {
  let locked = null;
  for (const p of (await api('/api/products')).filter((x) => x.customerId != null)) {
    const d = await api('/api/products/' + p.id);
    if (d.ordered) {
      locked = d;
      break;
    }
  }
  if (!locked) return fail('种子里找不到下过单、定了客户的产品');
  await (await openDetail(locked.id)).click();
  await dialog().waitFor();
  await waitChecked();
  const o = await owner();
  if (o.fixed !== locked.customerName || o.choosable || o.hint !== LOCKED || o.error)
    fail('下过单、定了客户的产品，所属客户应锁定在“' + locked.customerName + '”并写明原因：' + JSON.stringify(o));
  else ok('下过单的产品所属客户锁定：' + o.fixed);
  await shot('锁定');
  await cancel();
});

const created = await call(page, 'POST', '/products', { name: '虚构编辑窗试箱' + Date.now().toString(36) });
if (created.error) fail('建试用产品没成：' + created.error);

await step('所属客户能选', async () => {
  await (await openDetail(created.id)).click();
  await dialog().waitFor();
  await waitChecked();
  const o = await owner();
  if (o.fixed !== null || !o.choosable || o.hint !== FREE || o.error)
    fail('没下过单的产品所属客户应能选、说明写填了客户的后果：' + JSON.stringify(o));
  else ok('没下过单的产品所属客户能选');
  await shot('能选');
  await cancel();
});

await step('读产品详情失败', async () => {
  const edit = await openDetail(created.id);
  // 只拦编辑窗读这一条的那一次（详情面板已经读完）；回 500，不是“服务器正忙”，不自动再试
  const target = (url) => new URL(url).pathname === '/api/products/' + created.id;
  await page.route(target, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ message: '虚构的读取失败' }) })
      : route.continue(),
  );
  try {
    await edit.click();
    await dialog().waitFor();
    await dialog().getByText(READ_FAILED).waitFor();
    const o = await owner();
    if (o.fixed !== '未指定客户' || o.choosable || o.error !== '读取产品详情失败：虚构的读取失败')
      fail('读产品详情失败时所属客户应锁定、红字说清读失败：' + JSON.stringify(o));
    else ok('读产品详情失败时所属客户锁定并说明');
    await shot('读失败');
  } finally {
    await page.unroute(target);
  }
  await cancel();
});

await step('同名产品确认', async () => {
  await page.goto(BASE + '#products');
  await page.locator('main tbody tr').first().waitFor();
  await page.getByRole('button', { name: '新建产品', exact: true }).first().click();
  await dialog().waitFor();
  const name = dialog().locator('label.form-field', { has: page.locator('.form-field-label', { hasText: /^产品名称/ }) }).locator('input');
  await name.fill(created.name);
  await dialog().getByRole('button', { name: '保存产品', exact: true }).click();
  const warning = dialog().locator('.form-message.tone-warning');
  await warning.waitFor();
  const text = (await warning.innerText()).trim();
  const again = dialog().getByRole('button', { name: '是另一个产品，保存', exact: true });
  if (!text.startsWith('已有同名产品：') || !text.includes(created.name)) fail('同名提示没写出已有的同名产品：' + text);
  else if (!(await again.count()) || (await dialog().getByRole('button', { name: '保存产品', exact: true }).count()))
    fail('同名被拦后保存按钮应换成“是另一个产品，保存”');
  else ok('同名被拦：' + text.slice(0, 40) + '…，按钮换成“是另一个产品，保存”');
  await shot('同名');
  await name.press('End');
  await name.pressSequentially('乙');
  if ((await warning.count()) || !(await dialog().getByRole('button', { name: '保存产品', exact: true }).count()))
    fail('改了名称后同名提示应消失、按钮换回“保存产品”');
  else ok('改了名称后按钮换回“保存产品”');
  await cancel();
  const same = (await api('/api/products')).filter((p) => p.name.startsWith(created.name));
  if (same.length !== 1) fail('同名那次不该保存出新产品：' + same.map((p) => p.name).join('、'));
});

// 试用产品归档掉，同一组后面的流程看到的产品列表和原来一样
const archived = await call(page, 'POST', '/products/batch', { action: 'archive', items: [{ id: created.id, version: created.version }] });
if (archived.error || !archived.results?.[0]?.success) fail('归档试用产品没成：' + JSON.stringify(archived));

// 读失败那次故意回 500、同名那次服务端回 409，控制台会记“Failed to load resource”
const real = consoleErrors.filter((e) => !/status of (409|500)/.test(e));
if (real.length) fail('控制台报错：' + real.join(' | ').slice(0, 300));
await context.close();
