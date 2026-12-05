// 样式比对造状态用的小动作（style-scenes*.mjs 用）：点开详情、更多菜单、编辑窗、页头按钮、账号菜单，读接口。
// 只打开、点开，不保存；要读数据只发 GET。

/** 电脑版式的几种模式（style-run.mjs 的 MODES 里除了手机的；手机上没有的状态只截这几种） */
export const DESKTOP = ['desktop-light', 'desktop-dark', 'w1366-light', 'w1024-light', 'w800-light'];

export const dialog = (page) => page.locator('[role="dialog"][aria-modal="true"]').last();
export const visible = (locator) => locator.filter({ visible: true }).first();

/** 点一下：先正常点；被别的东西挡住、或者元素一直在动（右下角的小人）点不上，再强制点 */
export async function press(locator) {
  try {
    await locator.click({ timeout: 3000 });
  } catch {
    await locator.click({ timeout: 3000, force: true });
  }
}

/** 读接口（GET，带登录的 cookie） */
export const api = (page, path) =>
  page.evaluate(async (p) => {
    const r = await fetch('/api' + p);
    if (!r.ok) throw new Error(p + ' 回了 ' + r.status);
    return r.json();
  }, path);

/** 发页面里的事件（modules/core/web/events.ts 的 emit 发的就是 window 上的 CustomEvent） */
export const emit = (page, name, detail) =>
  page.evaluate(([n, d]) => window.dispatchEvent(new CustomEvent(n, { detail: d })), [name, detail]);

/** 点开列表第一行（排产板点第一张卡片），等右侧详情出来 */
export async function openFirstRow(page) {
  await openRow(page, visible(page.locator('main tbody tr, main .board-card')));
}
/** 点开某一行，等详情出来 */
export async function openRow(page, row) {
  await row.waitFor({ timeout: 5000 });
  await press(row);
  await page.locator('.detail-panel').first().waitFor({ timeout: 5000 });
  // 手机上详情是滑进来的，等停稳再点里面的按钮，不然点“更多”时页面滚动的距离每次不一样
  await page.waitForTimeout(600);
}
/** 详情里的“更多”菜单 */
export async function openMore(page) {
  await openFirstRow(page);
  const more = visible(
    page.locator('.detail-panel summary, .detail-panel button').filter({ hasText: '更多' }),
  );
  await more.waitFor({ timeout: 3000 });
  await press(more);
  // 页头也可能有一个收着的“更多”，只等看得见的菜单项
  await visible(page.locator('[role="menuitem"]')).waitFor({ timeout: 3000 });
}
/** 详情里的“编辑”：有按钮点按钮，没有就到“更多”里找 */
export async function openEdit(page) {
  await openFirstRow(page);
  await editOpenRecord(page);
}
/** 已经打开的详情里点“编辑”（或“更多”里的编辑、修改），等窗口出来 */
export async function editOpenRecord(page) {
  const button = visible(
    page.locator('.detail-panel').getByRole('button', { name: '编辑', exact: true }),
  );
  if (await button.count()) await press(button);
  else {
    const more = visible(
      page.locator('.detail-panel summary, .detail-panel button').filter({ hasText: '更多' }),
    );
    await press(more);
    await press(visible(page.getByRole('menuitem', { name: /^(编辑|修改)/ })));
  }
  await dialog(page).waitFor({ timeout: 5000 });
}
/** 页头的主按钮（新建、登记一类） */
export async function openPrimary(page) {
  await press(
    page.locator('main .page-actions button.primary, main .page-heading button.primary').first(),
  );
  await dialog(page).waitFor({ timeout: 5000 });
}
/** 页头“更多”里的一项（库存没有主按钮，新建库存品收在“更多”里；没有采购单的到货也在这里） */
export const fromHeadingMore = (name) => async (page) => {
  await press(
    visible(
      page
        .locator('main .page-actions summary, main .page-actions button')
        .filter({ hasText: '更多' }),
    ),
  );
  await press(visible(page.getByRole('menuitem', { name })));
  await dialog(page).waitFor({ timeout: 5000 });
};
/** 右上角账号菜单里的一项，等窗口出来 */
export async function fromAccountMenu(page, name) {
  await press(page.locator('.oi-account'));
  await page.locator('.account-menu').waitFor({ timeout: 5000 });
  const item = visible(page.getByRole('menuitem', { name }));
  await item.waitFor({ timeout: 8000 });
  await press(item);
  await dialog(page).waitFor({ timeout: 10000 });
}

/** 账号管理里点开虚构业务员（不是自己，才有“停用”），从“更多”里点停用，等确认窗（底栏是实心的危险按钮和取消） */
export async function disableConfirm(page) {
  await openRow(page, visible(page.locator('main tbody tr', { hasText: '虚构业务员' })));
  const more = page.locator('.detail-panel summary, .detail-panel button').filter({ hasText: '更多' });
  await press(visible(more));
  await press(visible(page.getByRole('menuitem', { name: '停用' })));
  await dialog(page).waitFor({ timeout: 5000 });
}

/** 数据管理（订单）里点开第一行的编辑窗：明细里有禁用的“数量单位”和描边的危险按钮“移除本项” */
export async function dataEditor(page) {
  await fromAccountMenu(page, '数据管理');
  await press(visible(dialog(page).locator('tbody tr.record-row td:nth-child(2)')));
  await dialog(page).getByRole('heading', { name: /^编辑 / }).waitFor({ timeout: 8000 });
}
