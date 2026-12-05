// 在隔离实例上用 axe 检查 WCAG 2.1 A/AA，每个登记外的违规都会让 test:ui 失败。
// 要扫的页面排成一张清单，轮流分给 flow-a11y-1/2/3.mjs 三组（run.mjs 的 a11y 系列），三组各起实例同时跑。
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BASE, DOMAIN, SP, a11yViolations, call, dialogOf, fail, go, login, ok, openAssistant, openChrome, step } from './lib.mjs';
import { clearStorageKeepTheme, settle } from './style-run.mjs';
import { scenes, setupActions } from './style-scenes.mjs';
import { buttonStateScenes } from './style-scenes-states.mjs';

/** 分几片：和 run.mjs 组表里 a11y 系列的组数、flow-a11y-*.mjs 的个数一致 */
export const SHARDS = 3;
const known = JSON.parse(readFileSync(new URL('./a11y-known.json', import.meta.url), 'utf8'));
const orderRows = 'main tbody tr.record-row';
const deliveries = '#warehouse?kind=finished&deliveries=1';
const reportOf = (shard) => join(SP || tmpdir(), `a11y-${shard + 1}.json`);

let page;
let dialog;
let panel;

function button(name, scope = page) {
  return scope.getByRole('button', { name, exact: true });
}

async function visit(hash, ready) {
  await go(page, hash);
  await page.locator(ready).first().waitFor();
}

async function enableFinance() {
  await go(page, '#finance-settings');
  await button('启用财务').click();
  await dialog.getByLabel('纳税人身份').selectOption('general');
  await button('确认启用', dialog).click();
  await dialog.waitFor({ state: 'hidden' });
}

async function financeTab(hash, label) {
  await go(page, hash);
  await button(label, page.locator('.fin-subbar .fin-segmented')).and(page.locator('.selected')).waitFor();
}

async function openDelivery() {
  const seeded = await call(page, 'GET', '/flow?kind=delivery&status=draft');
  if (!Array.isArray(seeded) || !seeded.length) throw new Error('隔离实例没有待送货单');
  await visit(deliveries + '&doc=' + seeded[0].id, '.detail-panel');
}

async function openDelete() {
  await openDelivery();
  await panel.locator('summary', { hasText: '更多' }).click();
  await panel.getByRole('menuitem', { name: '删除', exact: true }).click();
  await dialog.getByText(/会删除/).first().waitFor();
}

async function openConversation() {
  await visit('#dashboard', '.td-groups');
  const answer = '这是一条虚构的无障碍检查回复。';
  const queued = await page.request.post(new URL('__ui-check/replies', BASE).href, {
    data: [{ message: answer, toolCalls: [] }],
  });
  if (!queued.ok()) throw new Error('排入模型替身回复失败：' + queued.status());
  const box = await openAssistant(page);
  await box.fill('请简单问候。');
  const assistant = page.locator('[data-global-assistant]');
  await button('发送', assistant).click();
  await assistant.locator('.ga-message.ga-assistant .ga-text').getByText(answer).waitFor();
}

async function dismissDialog() {
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
}

const seen = new Set();
const report = [];
let plannedScans = 0;

async function matchKnown(violations) {
  return page.evaluate(
    ({ violations, known }) => violations.flatMap(({ rule, nodes }) => nodes.map(({ target }) => {
      if (target.length !== 1 || typeof target[0] !== 'string') return -1;
      const elements = document.querySelectorAll(target[0]);
      if (elements.length !== 1) return -1;
      const element = elements[0];
      return known.findIndex((entry) => entry.rule === rule && element.matches(entry.selector) &&
        (entry.text === undefined || element.textContent.trim() === entry.text));
    })),
    { violations, known },
  );
}

async function scan(name, prepare, close) {
  plannedScans++;
  await step(page, name, async () => {
    // 打印的状态（style-scenes-more.mjs 的 printScenes）换成了打印媒体，扫下一个之前换回屏幕；
    // 不换的话后面扫的都按打印排（白纸，深色的字落在白底上；助手面板打印时藏起来，等不到）
    await page.emulateMedia({ media: null });
    await prepare();
    const violations = await a11yViolations(page);
    const matches = await matchKnown(violations);
    report.push({ page: name, violations });
    let total = 0;
    let unregistered = 0;
    for (const { rule, help, nodes } of violations) {
      for (const node of nodes) {
        total++;
        const index = matches[total - 1];
        if (index >= 0) {
          seen.add(index);
          node.known = known[index].selector;
        } else {
          unregistered++;
          const details = node.failureSummary?.trim().replace(/\s*\n\s*/g, '；') || help;
          fail(`${name} / ${rule} / ${JSON.stringify(node.target)}：${details}`);
        }
      }
    }
    ok(`${name}：${violations.length} 条规则，${total} 处，其中登记外 ${unregistered} 处`);
    await close?.();
  });
}

// 样式比对登记的页面、详情、更多菜单、编辑窗、新建窗、确认窗、全局面板和业务状态（style-scenes.mjs）也逐个扫一遍；
// 按钮的悬停、按下这些（style-scenes-states.mjs）只改样子，不另扫
const sceneList = scenes.filter((scene) => !buttonStateScenes.includes(scene));

/** 和样式比对一样：清掉本地存储（留着主题），离开再进来，等页面停稳，做动作 */
async function enterScene(scene) {
  // 上一个状态没打开（停在空白页）时读不了本地存储，跳过清理，免得一处出错连累后面每一个
  if (new URL(page.url()).origin === new URL(BASE).origin) await clearStorageKeepTheme(page);
  await page.goto('about:blank');
  await page.goto(new URL(scene.hash || '#', BASE).href);
  await page.locator('.shell').waitFor();
  await settle(page);
  await scene.act?.(page);
}

/** 财务各页签的第二个起（手机、深色只扫各财务页的默认页签，页签之间结构一样、配色同一套） */
const financeSubTab = (scene) => /^#finance-[a-z]+\?tab=/.test(scene.hash ?? '');
// 电脑浅色全扫；手机、深色只挑排法、配色会变的：
// 手机扫各页面、新建窗和只在手机上有的（抽屉）；深色扫各页面、新建窗、详情、全局面板和助手
const phoneOnly = (scene) => !!scene.modes?.every((mode) => mode.startsWith('mobile'));
const phoneScenes = (scene) => !financeSubTab(scene) && (/^(页面|新建窗)-/.test(scene.id) || phoneOnly(scene));
const darkScenes = (scene) => !financeSubTab(scene) && /^(页面|新建窗|详情|全局|助手)-/.test(scene.id);

// 助手卡片的两个状态和助手面板的打印样子（style-scenes-more.mjs 里都是打开助手、等“查看修改内容并确认”）要一段带确认卡片的对话：
// 和样式比对准备阶段同一个动作（只出卡片，不点确认）。哪一片分到其中一个就先准备；卡片过一阵就过期，所以每一遍都先准备、先扫这几个
const [, assistantCard] = setupActions.find(([name]) => name === '助手留一段对话');
const needsCard = (scene) => scene.id.startsWith('助手-') || scene.id === '打印-助手面板';

/** 第几片（从 0 起）和轮到第几个：每片按同一顺序走完整张清单，第 n 个要扫的页面归第 n % 3 片 */
let shardIndex = 0;
let turn = 0;
const mine = () => turn++ % SHARDS === shardIndex;
const own = (name, prepare, close) => (mine() ? scan(name, prepare, close) : undefined);

/** mode 是样式比对的模式名（style-run.mjs 的 MODES），只扫那个模式下有的状态 */
async function scanScenes(label, mode, wanted = () => true) {
  const list = sceneList.filter((item) => (!item.modes || item.modes.includes(mode)) && wanted(item)).filter(mine);
  if (list.some(needsCard))
    await step(page, label + '准备带确认卡片的助手对话', async () => {
      await enterScene({ hash: '#orders' });
      await assistantCard(page);
    });
  for (const scene of [...list.filter(needsCard), ...list.filter((item) => !needsCard(item))])
    await scan(label + scene.id, () => enterScene(scene));
}

/** 登录页两种样子，登录，再扫启用财务之前的各页面和弹窗（财务概览要看没启用时的样子） */
async function beforeFinance() {
  // 本机打开的没有“自动登录”的勾，从域名打开的（替身 Caddy 的入口 DOMAIN）有
  await own('登录页', async () => {
    await page.goto(BASE);
    await page.locator('.login-card form').waitFor();
  });
  await own('登录页（从域名打开）', async () => {
    await page.goto(DOMAIN);
    await page.getByRole('checkbox', { name: /天内自动登录$/ }).waitFor();
  });
  await login(page);
  await own('今日', () => visit('#dashboard', '.td-groups'));
  await own('订单', () => visit('#orders', orderRows));
  await own('仓库', () => visit('#warehouse', orderRows));
  await own('采购', () => visit('#purchases', orderRows));
  await own('财务概览', () => visit('#finance', '.fin-page'));
  await own('新建订单弹窗', async () => {
    await visit('#orders', orderRows);
    await button('新建订单').first().click();
    await dialog.getByRole('heading', { name: '新建订单' }).waitFor();
  }, dismissDialog);
  await own('订单详情', async () => {
    await visit('#orders', orderRows);
    await page.locator(orderRows).first().click();
    await panel.waitFor();
  }, () => button('关闭详情', panel).click());
  await own('库存品详情', async () => {
    await visit('#warehouse', orderRows);
    await page.locator(orderRows).first().click();
    await panel.waitFor();
  }, () => button('关闭详情', panel).click());
  await own('送货单详情', openDelivery);
  await own('删除送货单确认窗', openDelete, dismissDialog);
  await own('安排送货弹窗', async () => {
    await go(page, deliveries);
    await button('安排送货').click();
    await dialog.getByRole('heading', { name: '安排送货' }).waitFor();
    await dialog.getByText('正在读取库存、订单和客户…').waitFor({ state: 'hidden' });
  }, dismissDialog);
}

/** 启用财务以后：财务页签、识别导入、数据管理、使用说明、助手对话和电脑浅色的各状态 */
async function afterFinance() {
  await step(page, '启用财务', enableFinance);
  await own('财务·账簿', () => financeTab('#finance-ledger?tab=books', '账簿'));
  await own('财务·往来账期', () => financeTab('#finance-ar?tab=terms', '账期'));
  await own('财务·正式报表', () => financeTab('#finance-reports?tab=reports', '正式报表'));
  await own('识别导入', () => visit('#ai-import', '.order-import'));
  await own('数据管理表格', async () => {
    await visit('#dashboard', '.td-groups');
    await page.locator('.oi-account').click();
    await page.locator('.account-menu').getByRole('menuitem', { name: '数据管理' }).click();
    await dialog.locator('.adm-data-table tbody tr').first().waitFor();
  }, dismissDialog);
  await own('使用说明', () => visit('#guide', '.guide-body'));
  await own('助手对话', openConversation, () => button('关闭聊天窗口').click());
  await scanScenes('电脑·', 'desktop-light');
}

/** 手机宽度，再换回电脑宽度深色 */
async function phoneAndDark() {
  await step(page, '切到手机宽度', async () => {
    await page.setViewportSize({ width: 390, height: 844 });
    await visit('#dashboard', '.td-groups');
    await page.locator('.mobile-tabbar').waitFor();
  });
  await own('手机今日', () => visit('#dashboard', '.td-groups'));
  await own('手机订单', () => visit('#orders', orderRows));
  await scanScenes('手机·', 'mobile-light', phoneScenes);
  await step(page, '切到电脑宽度深色', async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ colorScheme: 'dark' });
    await visit('#orders', orderRows);
    await page.locator('html[data-theme="dark"]').waitFor({ state: 'attached' });
  });
  await own('深色订单', () => visit('#orders', orderRows));
  await scanScenes('深色·', 'desktop-dark', darkScenes);
}

/** 跑第 shard 片（从 0 起）：各片都登录、启用财务、切手机和深色，只扫归自己的 */
export async function runA11yShard(shard) {
  const { hostname, port } = new URL(BASE);
  if (hostname !== '127.0.0.1' || Number(port) < 3201) throw new Error('用 npm run test:ui -- a11y 启动隔离实例');
  shardIndex = shard;
  const chrome = await openChrome({ width: 1440, height: 900, colorScheme: 'light', reducedMotion: 'reduce' });
  page = chrome.page;
  page.setDefaultTimeout(10000);
  dialog = dialogOf(page);
  panel = page.locator('.detail-panel');
  await beforeFinance();
  await afterFinance();
  await phoneAndDark();
  writeFileSync(reportOf(shard), JSON.stringify({ complete: report.length === plannedScans, seen: [...seen], report }, null, 2));
  console.log('无障碍清单：' + reportOf(shard));
  listUnusedEntries();
  await chrome.context.close();
}

/** 三片都跑完、每一处都扫成了，才看得出哪条登记已经用不上（后跑完的那片打出来；只跑了一两片时不打） */
function listUnusedEntries() {
  const parts = [];
  for (let shard = 0; shard < SHARDS; shard++) {
    if (!existsSync(reportOf(shard))) return;
    try {
      parts.push(JSON.parse(readFileSync(reportOf(shard), 'utf8')));
    } catch {
      return; // 别的片正在写
    }
  }
  if (!parts.every((part) => part.complete)) return;
  const used = new Set(parts.flatMap((part) => part.seen));
  known.forEach((entry, index) => {
    if (used.has(index)) return;
    const element = entry.text ? `${entry.selector} / ${entry.text}` : entry.selector;
    console.log(`可删除登记：${entry.rule} / ${element}（三片各场景均未出现）`);
  });
}
