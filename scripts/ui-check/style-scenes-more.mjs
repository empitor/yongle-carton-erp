// 样式比对的基础件和业务状态（style-scenes.mjs 合进总清单）：确认窗、页面提示、必填项标红、密码框、
// 手机抽屉、“新建”菜单；经营概况、AI 导入工作区、到货、完工、送货编辑窗、导出窗、排产板、助手对话和卡片、
// 数据管理编辑窗（里面有禁用的输入框和危险按钮）。和 style-scenes.mjs 一样只点开、不保存。
// 步骤照 scripts/ui-check/flow-*.mjs 里现成的走法：到货在 flow-mobile.mjs，完工在 flow-batches.mjs，
// 送货导出在 flow-shipping.mjs，AI 导入在 flow-intake.mjs，数据管理在 flow-settings.mjs。
import {
  api,
  dataEditor,
  dialog,
  disableConfirm,
  editOpenRecord,
  emit,
  fromAccountMenu,
  fromHeadingMore,
  openFirstRow,
  openMore,
  openPrimary,
  openRow,
  DESKTOP,
  press,
  visible,
} from './style-act.mjs';

const PHONE = ['mobile-light', 'mobile-dark'];

/** 页面提示（modules/core/web/events.ts 的 notify 发的 erp-notice 事件），等提示条出来 */
const toast = (message, tone) => async (page) => {
  await emit(page, 'erp-notice', { message, tone });
  await page.locator('.toast').waitFor({ timeout: 3000 });
};

/** 换地址（同一页里换 #，不重新载入），等页面取完数 */
async function goHash(page, hash) {
  await page.evaluate((h) => (location.hash = h), hash);
  await page.waitForTimeout(300);
  await page.getByText('正在打开页面').waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
}

/** 新建窗里不填就点保存：必填项标红、底栏上方说缺哪项。再点一下窗口标题，收掉浏览器自己弹的“请填写此字段”小气泡
 *  （它不在页面里，过几秒自己消失，留着截图每次不一样） */
async function saveEmpty(page) {
  await openPrimary(page);
  await press(dialog(page).locator('.editor-footer-actions button.primary').last());
  await dialog(page).locator('.has-error, .is-missing').first().waitFor({ timeout: 3000 });
  await dialog(page).locator('h2').first().click();
}

/** 种子里识别好的 AI 导入文件（server.mts 造的），按文件名打开它的工作区 */
const workspace = (fileName) => async (page) => {
  const { workspaces = [] } = await api(page, '/ai/imports');
  const w = workspaces.find((x) => x.fileName === fileName);
  if (!w) throw new Error('种子里没有识别好的 ' + fileName);
  await goHash(page, '#ai-import?workspace=' + w.id);
  await visible(page.locator('main .aii-pane-body')).waitFor({ timeout: 10000 });
};

/** 打开一张待送货的送货单的详情（种子里后几张没确认） */
async function pendingDelivery(page) {
  const pending = (await api(page, '/flow?kind=delivery')).find((d) => d.status === 'draft');
  if (!pending) throw new Error('种子里没有待送货的送货单');
  await goHash(page, '#warehouse?kind=finished&deliveries=1&doc=' + pending.id);
  await page.locator('.detail-panel').first().waitFor({ timeout: 5000 });
  await page.waitForTimeout(600);
}
/** 待送货的送货单 → 导出送货单窗 */
async function deliveryExport(page) {
  await pendingDelivery(page);
  await press(visible(page.locator('.detail-panel').getByRole('button', { name: '导出送货单', exact: true })));
  await dialog(page).waitFor({ timeout: 5000 });
}

/** 生产任务页的分段切到排产板 */
async function board(page) {
  await press(visible(page.locator('main .record-view-tabs button', { hasText: '排产板' })));
  await page.locator('main .board-card').first().waitFor({ timeout: 5000 });
}

/** 打开助手（准备阶段留了一段对话，打开时自动接着最近那段） */
async function assistant(page) {
  await emit(page, 'erp-open-assistant');
  await page.locator('.ga-panel').waitFor({ timeout: 5000 });
  await visible(page.getByRole('button', { name: '查看修改内容并确认' })).waitFor({ timeout: 8000 });
}

/** 新建订单窗里第 1 行产品的可搜索下拉，打了字的再等列表刷新 */
const productPicker = (typed) => async (page) => {
  await dialog(page).waitFor({ timeout: 5000 });
  const box = dialog(page).getByRole('combobox', { name: '第 1 行产品' });
  await press(box);
  if (typed) await box.fill(typed);
  await page.locator(typed ? '.combobox-list .combobox-empty' : '.combobox-list li[role="option"]').first().waitFor({ timeout: 5000 });
};

/** 顶栏搜索面板打了字 */
const searchFor = (typed, shown) => async (page) => {
  await press(page.locator('.top-search'));
  await page.locator('[role="dialog"]').last().waitFor({ timeout: 3000 });
  await page.keyboard.type(typed);
  await page.locator(shown).first().waitFor({ timeout: 5000 });
};

/** 助手头部“更多”菜单里的一项 */
const assistantMenu = (name, shown) => async (page) => {
  await emit(page, 'erp-open-assistant');
  await page.locator('.ga-panel .ga-head-actions').waitFor({ timeout: 5000 });
  await press(page.locator('.ga-head-actions .more-menu > summary'));
  await press(visible(page.getByRole('menuitem', { name, exact: true })));
  await page.locator(shown).first().waitFor({ timeout: 5000 });
  await page.waitForTimeout(400);
};

/** 成品库存里完工批次最多的那个库存品的详情，展开“估计已发完”的几批 */
async function finishedBatches(page) {
  let best = null;
  for (const it of await api(page, '/warehouse/items?kind=finished')) {
    const b = await api(page, '/flow/stock-batches/' + it.id);
    const n = Object.values(b).reduce((a, v) => a + (Array.isArray(v) ? v.length : 0), 0);
    if (!best || n > best.n) best = { it, n };
  }
  if (!best?.n) throw new Error('种子里没有完工批次');
  await openRow(page, visible(page.locator('main tbody tr', { hasText: best.it.name })));
  const done = visible(page.locator('.detail-panel .pur-batches-done > summary'));
  if (await done.count()) await press(done);
  await page.waitForTimeout(300);
}

/** 从账号菜单打开数据管理，勾上前 count 行 */
async function checkDataRows(page, count) {
  await fromAccountMenu(page, '数据管理');
  const boxes = dialog(page).locator('tbody input[type=checkbox]');
  await boxes.nth(1).waitFor({ timeout: 8000 });
  for (let i = 0; i < count; i++) await boxes.nth(i).check();
}

/** 不保存的几种：下拉、搜索面板打了字、助手的记忆和放大、数据管理的批量修改、成品批次 */
export const pickerScenes = [
  { id: '下拉-新订单产品', hash: '#orders?create=1', act: productPicker('') },
  { id: '下拉-没有匹配', hash: '#orders?create=1', act: productPicker('虚构查不到的产品') },
  { id: '全局-搜索有结果', hash: '#orders', modes: DESKTOP, act: searchFor('虚构', '.palette-item') },
  { id: '全局-搜索没结果', hash: '#orders', modes: DESKTOP, act: searchFor('查不到的东西', '.palette-empty') },
  { id: '助手-记忆', hash: '#orders', act: assistantMenu('记忆', '.ga-memory') },
  { id: '助手-放大窗口', hash: '#orders', modes: DESKTOP, act: assistantMenu('放大窗口', '.ga-panel.ga-large') },
  { id: '助手-浮动窗口', hash: '#orders', modes: DESKTOP, act: assistantMenu('改为浮动窗口', '.ga-panel:not(.ga-docked)') },
  {
    id: '数据管理-批量修改',
    hash: '#orders',
    act: async (page) => {
      await checkDataRows(page, 1);
      await press(visible(dialog(page).getByRole('button', { name: '批量修改' })));
      await dialog(page).locator('.adm-data-batch').waitFor({ timeout: 3000 });
    },
  },
  { id: '详情-成品批次', hash: '#warehouse?kind=finished', act: finishedBatches },
];

export const baseScenes = [
  { id: '确认窗-停用账号', hash: '#accounts', act: disableConfirm },
  { id: '页面提示-办完', hash: '#orders', act: toast('虚构提示：已保存订单。', 'done') },
  { id: '页面提示-没办成', hash: '#orders', act: toast('虚构提示：没保存上，请再试一次。', 'error') },
  { id: '页面提示-提醒', hash: '#orders', act: toast('虚构提示：有 2 张单据待核对。', 'info') },
  {
    id: '页面提示-窗口开着',
    hash: '#customers',
    act: async (page) => {
      await openPrimary(page);
      await toast('虚构提示：已保存客户。', 'done')(page);
    },
  },
  { id: '必填项标红-新建客户', hash: '#customers', act: saveEmpty },
  { id: '必填项标红-新建订单', hash: '#orders', act: saveEmpty },
  { id: '密码框-修改密码', hash: '#orders', act: (page) => fromAccountMenu(page, '修改密码') },
  {
    id: '密码框-显示密码',
    hash: '#orders',
    act: async (page) => {
      await fromAccountMenu(page, '修改密码');
      const field = dialog(page).locator('input[type="password"]').first();
      await field.fill('Fictional-1');
      await press(visible(dialog(page).getByRole('button', { name: /显示/ })));
    },
  },
  {
    id: '手机抽屉',
    hash: '#orders',
    modes: PHONE,
    act: async (page) => {
      await press(page.getByRole('button', { name: '切换导航' }));
      await page.locator('.mobile-backdrop').waitFor({ timeout: 3000 });
    },
  },
  {
    id: '顶栏新建菜单',
    hash: '#orders',
    act: async (page) => {
      await press(page.locator('.top-new > button'));
      await page.locator('.top-new-menu').waitFor({ timeout: 3000 });
    },
  },
  { id: '数据管理-编辑窗', hash: '#orders', act: dataEditor },
  {
    id: '数据管理-勾选条',
    hash: '#orders',
    act: async (page) => {
      await checkDataRows(page, 2);
      await dialog(page).locator('.adm-data-selection .selection-bar').waitFor({ timeout: 3000 });
    },
  },
];

export const businessScenes = [
  { id: 'AI导入-订单工作区', hash: '#ai-import', act: workspace('虚构客户订单.png') },
  { id: 'AI导入-到货工作区', hash: '#ai-import', act: workspace('虚构供应商送货单.jpg') },
  {
    id: '编辑窗-登记到货',
    hash: '#warehouse?arrivals=1',
    act: fromHeadingMore('登记没有采购单的到货'),
  },
  {
    id: '编辑窗-登记完工',
    hash: '#production?view=production&create=1',
    act: (page) => dialog(page).waitFor({ timeout: 5000 }),
  },
  { id: '详情-待送货送货单', hash: '#warehouse?kind=finished&deliveries=1', act: pendingDelivery },
  {
    id: '编辑窗-待送货送货单',
    hash: '#warehouse?kind=finished&deliveries=1',
    act: async (page) => {
      await pendingDelivery(page);
      await editOpenRecord(page);
    },
  },
  { id: '导出窗-送货单', hash: '#warehouse?kind=finished&deliveries=1', act: deliveryExport },
  {
    id: '导出窗-送货单预览',
    hash: '#warehouse?kind=finished&deliveries=1',
    act: async (page) => {
      await deliveryExport(page);
      await press(dialog(page).getByRole('button', { name: '预览送货单' }));
      await dialog(page).getByRole('button', { name: '返回导出' }).waitFor({ timeout: 8000 });
      await page.waitForTimeout(800);
    },
  },
  { id: '页面-排产板', hash: '#production', act: board },
  {
    id: '详情-排产板',
    hash: '#production',
    act: async (page) => {
      await board(page);
      await openFirstRow(page);
    },
  },
  {
    id: '更多菜单-排产板',
    hash: '#production',
    act: async (page) => {
      await board(page);
      await openMore(page);
    },
  },
  { id: '助手-对话和卡片', hash: '#orders', act: assistant },
  {
    id: '助手-卡片核对',
    hash: '#orders',
    act: async (page) => {
      await assistant(page);
      await press(visible(page.getByRole('button', { name: '查看修改内容并确认' })));
      await page.locator('[data-global-assistant] .ga-review-actions').waitFor({ timeout: 8000 });
    },
  },
];

/** 打印的样子：先把页面点到那个样子，再按打印媒体排（style-run.mjs 每个状态开始前换回屏幕） */
const printed = (prepare) => async (page) => {
  if (prepare) await prepare(page);
  await page.emulateMedia({ media: 'print' });
};
const PRINT_MODES = ['desktop-light', 'desktop-dark', 'mobile-light'];
export const printScenes = [
  ['订单', '#orders'],
  ['订单详情', '#orders', openFirstRow],
  ['成品库存', '#warehouse?kind=finished'],
  ['库存流水', '#warehouse?flow=1'],
  ['生产任务', '#production'],
  ['助手面板', '#orders', assistant],
].map(([id, hash, prepare]) => ({ id: '打印-' + id, hash, modes: PRINT_MODES, act: printed(prepare) }));
