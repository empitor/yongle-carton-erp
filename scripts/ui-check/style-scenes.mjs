// 样式比对要走的页面和状态（style-compare.mjs 用）。只打开、点开、再关掉，不保存任何东西；
// 唯一的写入在准备阶段（setupActions，只在电脑浅色里、各模式开跑之前）：启用财务、给助手留一段带确认卡片的对话。
// 每个状态：{ id, hash, act?(page), modes? }。act 抛错就记成“造不出来”，接着跑下一个。
// 基础件和业务的状态、打印的样子在 style-scenes-more.mjs，按钮的四种状态和别的悬停在 style-scenes-states.mjs，
// 小动作在 style-act.mjs。
import {
  DESKTOP,
  api,
  dialog,
  emit,
  fromAccountMenu,
  fromHeadingMore,
  openEdit,
  openFirstRow,
  openMore,
  openPrimary,
  press,
  visible,
} from './style-act.mjs';
import { baseScenes, businessScenes, pickerScenes, printScenes } from './style-scenes-more.mjs';
import { buttonStateScenes, hoverScenes } from './style-scenes-states.mjs';

const pages = [
  ['首页', '#'],
  ['业务概览', '#dashboard'],
  ['经营概况', '#dashboard?view=overview'],
  ['订单', '#orders'],
  ['客户', '#customers'],
  ['产品', '#products'],
  ['使用说明', '#guide'],
  ['收件箱', '#inbox'],
  ['AI导入', '#ai-import'],
  ['AI设置', '#ai-settings'],
  ['AI设置-提示词', '#ai-settings?tab=prompts'],
  ['AI设置-单据模板', '#ai-settings?tab=templates'],
  ['AI设置-消息接入', '#ai-settings?tab=channels'],
  ['AI设置-工具', '#ai-settings?tab=tools'],
  ['账号', '#accounts'],
  ['回收站', '#trash'],
  ['供应商', '#suppliers'],
  ['采购', '#purchases'],
  ['原材料库存', '#warehouse?kind=raw'],
  ['成品库存', '#warehouse?kind=finished'],
  ['到货', '#warehouse?arrivals=1'],
  ['送货', '#warehouse?kind=finished&deliveries=1'],
  ['库存流水', '#warehouse?flow=1'],
  ['到货页', '#warehouse?arrivals=1'],
  ['生产任务', '#production'],
  ['完工记录', '#production?view=production'],
  ['财务概览', '#finance'],
  ['财务台账', '#finance-flow'],
  ['财务台账-缺税率', '#finance-flow?missing=1'],
  ['财务设置', '#finance-settings'],
  ['财务设置-科目', '#finance-settings?tab=accounts'],
];
// 财务各页签（modules/core/shared/pages.ts 里登记的，第一个是不带 tab 的默认页签）
const financeTabs = [
  ['应收应付', 'finance-ar', ['', 'soon', 'statement', 'terms', 'held', 'aging', 'plan', 'discount', 'deposits', 'interest']],
  ['资金', 'finance-cash', ['', 'accounts', 'notes', 'invoices', 'bank', 'matching', 'tax']],
  ['成本', 'finance-costs', ['', 'assets', 'payroll', 'costing', 'margin']],
  ['账簿', 'finance-ledger', ['', 'events', 'vouchers', 'books', 'templates', 'audit']],
  ['报表', 'finance-reports', ['', 'closing', 'budget', 'balance', 'profit', 'cashflow', 'trial', 'periods']],
];
// 以前的名字（基线里有的）照旧，免得同一个页面换了名字
const tabNames = { soon: '将到期', events: '业务事件', vouchers: '凭证', books: '明细账', periods: '期间' };
const financePages = financeTabs.flatMap(([name, page, tabs]) =>
  tabs.map((t) => [t ? name + '-' + (tabNames[t] || t) : name, '#' + page + (t ? '?tab=' + t : '')]),
);

// 有详情的列表：详情、更多菜单、编辑窗。第一条记录的详情里没有“更多”或“编辑”的标 false
// （按 0.8.4 时的页面试出来的；页面改了以后能点了，把 false 去掉就会跟着截）
const lists = [
  ['订单', '#orders'],
  ['客户', '#customers'],
  ['产品', '#products'],
  ['供应商', '#suppliers'],
  ['采购', '#purchases'],
  ['原材料库存', '#warehouse?kind=raw'],
  ['成品库存', '#warehouse?kind=finished'],
  ['到货', '#warehouse?arrivals=1', { edit: false }],
  ['送货', '#warehouse?kind=finished&deliveries=1', { edit: false }],
  ['库存流水', '#warehouse?flow=1', { more: false, edit: false }],
  ['生产任务', '#production', { edit: false }],
  ['完工记录', '#production?view=production', { edit: false }],
  ['收件箱', '#inbox', { edit: false }],
  ['账号', '#accounts', { edit: false }],
  ['财务台账', '#finance-flow', { more: false, edit: false }],
];

// 页头主按钮打开的窗口
const creates = [
  ['订单', '#orders'],
  ['客户', '#customers'],
  ['产品', '#products'],
  ['供应商', '#suppliers'],
  ['采购', '#purchases'],
  ['送货', '#warehouse?kind=finished&deliveries=1'],
  ['生产任务', '#production'],
  ['账号', '#accounts'],
  ['资金', '#finance-cash'],
  ['账簿-凭证', '#finance-ledger?tab=vouchers'],
];

const globals = [
  {
    id: '全局-账号菜单',
    hash: '#orders',
    act: async (page) => {
      await press(page.locator('.oi-account'));
      await page.locator('.account-menu').waitFor({ timeout: 3000 });
    },
  },
  {
    id: '全局-数据管理',
    hash: '#orders',
    act: async (page) => {
      await fromAccountMenu(page, '数据管理');
      await page.waitForTimeout(800);
    },
  },
  {
    id: '全局-搜索面板',
    hash: '#orders',
    modes: DESKTOP,
    act: async (page) => {
      await press(page.locator('.top-search'));
      await page.locator('[role="dialog"]').last().waitFor({ timeout: 3000 });
    },
  },
  {
    id: '全局-助手面板',
    hash: '#orders',
    act: async (page) => {
      // 小人一直在动、手机上又可能收在边上，点它不稳；发顶栏按钮用的同一个打开事件（modules/core/web/events.ts 的 emit）
      await emit(page, 'erp-open-assistant');
      await page.locator('.ga-panel').waitFor({ timeout: 5000 });
    },
  },
  {
    id: '全局-筛选弹层',
    hash: '#orders',
    act: async (page) => {
      await press(page.locator('.filter-popover-toggle').first());
      await page.waitForTimeout(300);
    },
  },
  {
    id: '全局-勾选条',
    hash: '#orders',
    // 手机上列表是卡片，没有勾选框
    modes: DESKTOP,
    act: async (page) => {
      const box = page.locator('main tbody tr input[type="checkbox"]').first();
      await box.waitFor({ state: 'attached', timeout: 5000 });
      await press(box);
      await page.waitForTimeout(300);
    },
  },
];

export const scenes = [
  ...[...pages, ...financePages].map(([id, hash]) => ({ id: '页面-' + id, hash })),
  ...lists.flatMap(([id, hash, has = {}]) => [
    { id: '详情-' + id, hash, act: openFirstRow },
    ...(has.more === false ? [] : [{ id: '更多菜单-' + id, hash, act: openMore }]),
    ...(has.edit === false ? [] : [{ id: '编辑窗-' + id, hash, act: openEdit }]),
  ]),
  ...creates.map(([id, hash]) => ({ id: '新建窗-' + id, hash, act: openPrimary })),
  { id: '新建窗-原材料库存', hash: '#warehouse?kind=raw', act: fromHeadingMore(/新建/) },
  { id: '新建窗-成品库存', hash: '#warehouse?kind=finished', act: fromHeadingMore(/新建/) },
  ...globals,
  ...baseScenes,
  ...businessScenes,
  ...pickerScenes,
  ...buttonStateScenes,
  ...hoverScenes,
  ...printScenes,
];

/** 登录页的链接点进去的那一页（忘记密码、申请账号），等表单换好 */
const loginView = (name) => async (page) => {
  await press(page.getByRole('button', { name, exact: true }));
  await page.getByRole('button', { name: '登录', exact: true }).waitFor({ state: 'detached', timeout: 5000 });
};

/** 登录前的状态（每种模式各截一次，登录之前）：登录页、密码不对的提示、忘记密码、申请账号；记住了两个账号的登录页 */
export const loginScenes = [
  { id: '登录页' },
  {
    id: '登录页-密码不对',
    act: async (page) => {
      // 用户名是种子里没有的，不给虚构账号攒失败次数
      await page.getByLabel('用户名').fill('虚构没有的账号');
      await page.getByLabel('密码', { exact: true }).fill('Fictional-wrong-1');
      await press(page.getByRole('button', { name: '登录', exact: true }));
      await page.locator('.auth-form [role="alert"]').waitFor({ timeout: 5000 });
    },
  },
  { id: '登录页-忘记密码', act: loginView('忘记密码') },
  { id: '登录页-申请账号', act: loginView('申请账号') },
  {
    id: '登录页-已记住账号',
    act: async (page) => {
      // 和 src/recent-accounts.ts 存的一样：只记名字和用过的时间（钟是定住的，“今天用过”“昨天用过”每次一样）
      await page.evaluate(() => {
        const at = (days) => new Date(Date.now() - days * 86400000).toISOString();
        const list = [
          { name: '虚构管理员', at: at(0) },
          { name: '虚构业务员', at: at(1) },
        ];
        localStorage.setItem('erp-recent-accounts', JSON.stringify(list));
      });
      await page.reload();
      await page.locator('.login-accounts').waitFor({ timeout: 5000 });
    },
  },
];

/** 准备阶段（只在电脑浅色里截）：未启用财务的样子、启用窗，然后启用财务，后面各模式都看启用后的页面 */
export const setupScenes = [
  { id: '准备-财务概览-未启用', hash: '#finance' },
  { id: '准备-财务设置-未启用', hash: '#finance-settings' },
  {
    id: '准备-启用财务窗',
    hash: '#finance-settings',
    act: async (page) => {
      await press(page.getByRole('button', { name: '启用财务' }).first());
      await dialog(page).waitFor({ timeout: 5000 });
      const select = dialog(page)
        .locator('label.field', { hasText: '纳税人身份' })
        .locator('select')
        .first();
      if (await select.count()) await select.selectOption('general');
    },
  },
];

/** 准备阶段截完以后做的写入（[名字, 动作]），各模式开跑之前做完，所以每种模式看到的数据一样 */
export const setupActions = [
  [
    '启用财务',
    async (page) => {
      // 接着上面“准备-启用财务窗”留着的窗口
      await press(dialog(page).getByRole('button', { name: '确认启用', exact: true }));
      await page.waitForTimeout(1500);
    },
  ],
  [
    '助手留一段对话',
    async (page) => {
      // 模型替身下一次回复：提出删除一张待送货的送货单（只出确认卡片，不点确认，什么都不删）
      const pending = (await api(page, '/flow?kind=delivery')).find((d) => d.status === 'draft');
      if (!pending) throw new Error('种子里没有待送货的送货单');
      const calls = [{ name: 'records.delete', args: { module: 'deliveries', id: pending.id } }];
      await page.evaluate(
        (body) => fetch('/__ui-check/replies', { method: 'POST', body }),
        JSON.stringify([{ message: '', toolCalls: calls }]),
      );
      await emit(page, 'erp-open-assistant');
      const box = page.locator('[data-global-assistant] .ga-panel textarea').first();
      await box.fill('把送货单 ' + pending.number + ' 删掉');
      await press(page.locator('[data-global-assistant]').getByRole('button', { name: '发送' }));
      const review = page.getByRole('button', { name: '查看修改内容并确认' });
      await visible(review).waitFor({ timeout: 15000 });
    },
  ],
];

/** 页面上一直在变、比不了的地方：截图时盖住，算样式时跳过（要加的话写在这里） */
export const ignoreSelectors = [];
/** 只在截图时藏起来、样式照比的：右下角的小甬小勒（眼睛跟着鼠标、姿势随时间变，像素每次不一样） */
export const screenshotMask = ['.ga-launcher'];
