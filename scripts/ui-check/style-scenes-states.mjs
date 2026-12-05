// 按钮的悬停、聚焦、按下、禁用四种状态（style-scenes.mjs 合进总清单）。鼠标、键盘造出来的状态每次不一样，
// 这里用 Chrome 调试协议的 CSS.forcePseudoState 把伪类强加在选中的按钮上（不动页面结构，只在这一页有效）：
//   悬停 :hover；聚焦 :focus + :focus-visible（外层加 :focus-within）；按下 :hover + :focus + :active（外层同上）；
//   禁用：给按钮（编辑窗里另有一个输入框、下拉、多行框）设上 disabled。
// 每组先把页面点到那个样子（详情开着、编辑窗、确认窗、数据管理编辑窗），再把这一组的按钮同时强加同一种状态。
// 覆盖：主按钮、次要按钮、危险按钮（实心、描边）、图标按钮、编辑窗底栏按钮、列表工具栏按钮（筛选、分段）、顶栏“新建”；
// 另有几处容易被通用写法压过的：“更多”菜单项、侧栏当前页、顶栏搜索框、右下角小人、放按钮的地方的禁用按钮（禁用时悬停），
// 和几处自带阴影的（财务页签当前项、助手头部按钮、手机子导航当前项）的聚焦光圈。AI 导入文件栏的不放：
// 多开一次工作区会和别的模式同时打开的那一份抢版本（“识别结果已变化”），把 AI导入-*工作区 弄成造不准。
// 要加按钮：在下面 groups 的 targets 里加选择器（每个选择器取看得见的第一个，这一种模式里没有就跳过）；
// states 只写要的几种（不写是悬停、聚焦、按下、禁用四种），modes 只写要的几种模式（不写是全部）。
// 按钮以外只有悬停会变的（表头排序、列表行、侧栏、今日页和概况的条目、菜单项这类）在后面 hoverGroups，
// 状态名“悬停-组名”，同样强加 :hover。
import {
  dataEditor,
  dialog,
  disableConfirm,
  emit,
  fromAccountMenu,
  openFirstRow,
  openMore,
  openPrimary,
  press,
} from './style-act.mjs';

const DIALOG = '[role="dialog"][aria-modal="true"]';
const nothing = async () => {};
/** 打开助手面板 */
async function assistantPanel(page) {
  await emit(page, 'erp-open-assistant');
  await page.locator('.ga-panel .ga-head-actions').waitFor({ timeout: 5000 });
}
/** 打开数据管理窗口（订单），等记录表出来 */
async function dataList(page) {
  await fromAccountMenu(page, '数据管理');
  await dialog(page).locator('tbody tr.record-row').first().waitFor({ timeout: 8000 });
}
/** 打开右上角账号菜单 */
async function accountMenu(page) {
  await press(page.locator('.oi-account'));
  await page.locator('.account-menu').waitFor({ timeout: 3000 });
}
/** 打开顶栏“新建”菜单 */
async function newMenu(page) {
  await press(page.locator('.top-new > button'));
  await page.locator('.top-new-menu').waitFor({ timeout: 3000 });
}

const groups = [
  {
    id: '列表页',
    hash: '#orders',
    prepare: openFirstRow,
    targets: [
      'main .page-actions button.primary',
      '.detail-panel .record-actions button.primary',
      '.detail-panel .record-actions button.secondary',
      '.detail-panel .detail-panel-head button.icon-button',
      'main .filter-popover-toggle',
      'main .list-toolbar-scope button:not(.selected)',
      '.top-new > button',
    ],
  },
  {
    id: '编辑窗',
    hash: '#orders',
    prepare: openPrimary,
    targets: [
      `${DIALOG} .editor-footer-actions button.primary`,
      `${DIALOG} .editor-footer-actions button.secondary`,
      `${DIALOG} .modal-head button.icon-button`,
      `${DIALOG} .sales-line-actions button.icon-button`,
      `${DIALOG} .management-dialog-body button.secondary`,
    ],
    inputs: [`${DIALOG} input[type="text"], ${DIALOG} input:not([type])`, `${DIALOG} select`, `${DIALOG} textarea`],
  },
  {
    id: '确认窗',
    hash: '#accounts',
    prepare: disableConfirm,
    targets: [`${DIALOG} .editor-footer-actions button.danger-solid`, `${DIALOG} .editor-footer-actions button.secondary`],
  },
  {
    id: '数据管理',
    hash: '#orders',
    prepare: dataEditor,
    targets: [`${DIALOG} button.danger`, `${DIALOG} button.adm-data-add`],
  },
  {
    id: '外壳和菜单',
    hash: '#orders',
    prepare: openMore,
    targets: ['[role="menuitem"]', '.erp-nav-item.selected', '.top-search', '.ga-launcher'],
    states: ['悬停', '聚焦', '按下'],
  },
  { id: '页头禁用按钮', hash: '#orders', prepare: nothing, targets: ['.top-new > button'], states: ['禁用悬停'] },
  { id: '财务页签', hash: '#finance', prepare: nothing, targets: ['.fin-nav-track a.selected'], states: ['聚焦'] },
  { id: '助手头部', hash: '#orders', prepare: assistantPanel, targets: ['.ga-head-actions > button'], states: ['聚焦'] },
  {
    id: '手机子导航',
    hash: '#warehouse?kind=finished',
    prepare: nothing,
    targets: ['.mobile-subnav button.selected'],
    states: ['聚焦'],
    modes: ['mobile-light', 'mobile-dark'],
  },
];

// 按钮以外只有悬停会变的：每组只强加 :hover（列表行和行里的东西分开两组，免得行的底色盖住格子里的变化）
const hoverGroups = [
  {
    id: '订单列表',
    hash: '#orders',
    prepare: nothing,
    targets: [
      'main th > button.th-sort',
      'main .panel tbody tr.record-row',
      '.erp-nav-item:not(.selected)',
      'main .list-search input',
      'main .page-actions .more-menu > summary',
      '.mobile-tab:not(.selected)',
    ],
  },
  {
    id: '订单详情',
    hash: '#orders',
    prepare: openFirstRow,
    targets: [
      '.detail-panel .record-view-tabs button:not(.selected)',
      '.detail-panel .more-menu > summary',
      '.detail-panel a',
      'main .row-key',
    ],
  },
  {
    id: '库存流水',
    hash: '#warehouse?flow=1',
    prepare: nothing,
    targets: ['main .unified-table-region tbody tr', 'main .unified-table-region th'],
  },
  { id: '账号列表', hash: '#accounts', prepare: nothing, targets: ['.accounts-section tbody tr.record-row'] },
  {
    id: '数据管理',
    hash: '#orders',
    prepare: dataList,
    targets: [`${DIALOG} .unified-table-region tbody tr.record-row`, `${DIALOG} .list-search input`],
  },
  { id: '今日页', hash: '#', prepare: nothing, targets: ['.td-row', '.td-group .td-all', '.td-act button'] },
  {
    id: '经营概况',
    hash: '#dashboard?view=overview',
    prepare: (page) => page.locator('main .bo-metric').first().waitFor({ timeout: 8000 }),
    targets: ['.bo-metric', '.bo-stock', '.bo-movements > a', '.bo-activity a'],
  },
  { id: '使用说明', hash: '#guide', prepare: nothing, targets: ['.guide-toc button:not(.selected)'] },
  { id: '账号菜单', hash: '#orders', prepare: accountMenu, targets: ['.account-menu > button'] },
  { id: '新建菜单', hash: '#orders', prepare: newMenu, targets: ['.top-new-menu a'] },
];

// 名字 →[强加的伪类（null 是不强加）, 外层加 :focus-within, 设成 disabled]
const STATES = {
  悬停: [['hover'], false, false],
  聚焦: [['focus', 'focus-visible'], true, false],
  按下: [['hover', 'focus', 'active'], true, false],
  禁用: [null, false, true],
  禁用悬停: [['hover'], false, true],
};
const DEFAULT_STATES = ['悬停', '聚焦', '按下', '禁用'];

// 每个页面一个调试协议会话（换页以后强加的状态跟着旧页面没了，会话接着用）。
// 一个状态里只取一次文档（DOM.getDocument）：再取一次，前面强加的状态就没了
const sessions = new WeakMap();
async function cdp(page) {
  if (!sessions.has(page)) sessions.set(page, await page.context().newCDPSession(page));
  const s = sessions.get(page);
  await s.send('DOM.enable');
  await s.send('CSS.enable');
  await s.send('DOM.getDocument', { depth: 0 });
  return s;
}

/** 挑出要强加状态的元素，放进 window.__styleForce（每个选择器看得见的第一个），返回个数；
 *  withAncestors 时把它们的外层也放进 window.__styleForceAround（加 :focus-within） */
const pick = (page, selectors, withAncestors) =>
  page.evaluate(
    ([list, around]) => {
      const shown = (el) => el.getClientRects().length > 0;
      const els = list.map((s) => [...document.querySelectorAll(s)].find(shown)).filter(Boolean);
      const outer = new Set();
      if (around)
        for (const el of els) for (let p = el.parentElement; p; p = p.parentElement) outer.add(p);
      window.__styleForce = els;
      window.__styleForceAround = [...outer];
      return els.length;
    },
    [selectors, withAncestors],
  );

async function forceAll(s, name, classes) {
  const { result } = await s.send('Runtime.evaluate', { expression: `window.${name}.length` });
  for (let i = 0; i < result.value; i++) {
    const { result: el } = await s.send('Runtime.evaluate', { expression: `window.${name}[${i}]` });
    const { nodeId } = await s.send('DOM.requestNode', { objectId: el.objectId });
    await s.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: classes });
  }
}

/** 一组按钮同时进一种状态 */
const enter = (group, [classes, around, disable]) => async (page) => {
  await group.prepare(page);
  await page.waitForTimeout(300);
  const found = await pick(page, group.targets, around);
  if (!found) throw new Error('这一组的按钮一个都没找到');
  if (disable) {
    if (group.inputs && !classes) await pick(page, [...group.targets, ...group.inputs], false);
    await page.evaluate(() => window.__styleForce.forEach((el) => (el.disabled = true)));
  }
  if (!classes) return;
  // 列表读完数换一批行时，强加在旧元素上的状态跟着没了：强加后等一会儿，挑中的元素被换掉了就重挑重加（最多三次）
  for (let i = 0; i < 3; i++) {
    const s = await cdp(page);
    await forceAll(s, '__styleForce', classes);
    if (around) await forceAll(s, '__styleForceAround', ['focus-within']);
    await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(300);
    if (await page.evaluate(() => window.__styleForce.every((el) => el.isConnected))) return;
    await pick(page, group.targets, around);
  }
};

export const buttonStateScenes = groups.flatMap((g) =>
  (g.states || DEFAULT_STATES).map((state) => ({
    id: `按钮状态-${g.id}-${state}`,
    hash: g.hash,
    ...(g.modes ? { modes: g.modes } : {}),
    act: enter(g, STATES[state]),
  })),
);

export const hoverScenes = hoverGroups.map((g) => ({
  id: `悬停-${g.id}`,
  hash: g.hash,
  act: enter(g, STATES['悬停']),
}));
