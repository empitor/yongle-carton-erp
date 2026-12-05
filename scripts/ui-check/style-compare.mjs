// 样式改前改后比对：同一批页面和状态（style-scenes.mjs），电脑和手机宽度、浅色和深色，另加 1366、1024、800 三档浅色，
// 每个状态截图、导出每个元素计算后的样式（只留和版式有关的属性）和位置大小、记下哪些样式规则命中过、规则写的属性赢过哪些。
// 先存基线，改完样式再跑一次对比：哪些元素的样式变了、截图差多少像素、哪些规则从没命中、命中过的规则里哪些属性从没赢过。
//
// 用法：
//   node scripts/ui-check/style-compare.mjs baseline   存基线（默认跑两遍，两遍之间会变的元素和像素记成“抖动”，以后对比时跳过）
//   node scripts/ui-check/style-compare.mjs compare    再跑一遍，和基线比，结果写进 <目录>/对比结果.md；有差异时退出码 1
//   node scripts/ui-check/style-compare.mjs diff       不跑，只把已有的 current 和基线重新比一次
//   node scripts/ui-check/style-compare.mjs --list     列出全部状态和各在哪几种模式里截
// 选项：--dir 目录（默认 系统临时目录/erp-style-compare）  --modes desktop-light,mobile-dark（全部模式见 style-run.mjs 的 MODES）
//       --only 正则（按状态名筛）  --once（baseline 只跑一遍，不算抖动）  --port 端口（默认 3195）
//       --reuse-build（目录里已有构建就不再构建；只在调场景时用，改了样式一定不要带）
//
// 自己构建到临时目录、起隔离实例（虚构数据，和 npm run test:ui 同一套 server.mts），用完关掉。不碰真实数据和项目的 dist。
// 页面和状态清单在 style-scenes.mjs（按钮的悬停、聚焦、按下、禁用和别的元素的悬停在 style-scenes-states.mjs，
// 用 CDP 强制伪类；打印的样子在 style-scenes-more.mjs，按打印媒体排），
// 起实例和逐个状态走在 style-run.mjs，在页面里取样式、记命中的两段在 style-page.mjs，比较和出结果在 style-diff.mjs。
// 浏览器和服务端的钟都定在业务日中午（style-clock.mjs），两遍之间时间不抖；两次要在同一个业务日（北京时间）里跑，
// 改样式前后都用同一份组件代码跑，组件改了会算成“结构变了”。
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { scenes, setupScenes, loginScenes, ignoreSelectors, screenshotMask } from './style-scenes.mjs';
import { MODES, failedLines, readOptions, runPass, settle } from './style-run.mjs';
import { compare, computeUnstable } from './style-diff.mjs';
import {
  PROPS,
  PSEUDO_PROPS,
  cascadeHelpersInPage,
  cascadeRulesInPage,
  hitsInPage,
  snapshotInPage,
  winsInPage,
} from './style-page.mjs';

const args = process.argv.slice(2);
const command = args[0] && !args[0].startsWith('--') ? args[0] : '';
const { option, port, only, modes, reuseBuild } = readOptions(args, '3195');
const dir = option('--dir', join(tmpdir(), 'erp-style-compare'));

if (args.includes('--list')) {
  const all = Object.keys(MODES);
  const rows = [
    ...setupScenes.map((s) => ({ ...s, modes: ['desktop-light'] })),
    ...loginScenes,
    ...scenes,
  ];
  for (const s of rows) console.log(s.id.padEnd(26) + (s.hash || '').padEnd(42) + (s.modes || all).join(','));
  const states = rows.reduce((n, s) => n + (s.modes || all).length, 0);
  console.log(`共 ${rows.length} 个状态，全部模式合起来 ${states} 张`);
  process.exit(0);
}
if (!['baseline', 'compare', 'diff'].includes(command)) {
  console.error(
    '用法：node scripts/ui-check/style-compare.mjs baseline|compare|diff [--dir 目录] [--modes …] [--only 正则]',
  );
  process.exit(2);
}

/** 先取样式、记命中，最后截图：整页截图要临时改窗口大小，“更多”菜单这类遇到窗口变化会自己关掉，
 *  所以点开过东西的状态只截当前窗口，没点过的页面截整页。 */
async function capture(page, { out, known, log }, id, { fullPage = true } = {}) {
  await settle(page);
  const snap = await page.evaluate(snapshotInPage, {
    props: PROPS,
    pseudoProps: PSEUDO_PROPS,
    ignore: ignoreSelectors,
  });
  writeFileSync(join(out, id + '.json'), JSON.stringify({ url: page.url(), fullPage, ...snap }));
  await page.evaluate(cascadeHelpersInPage);
  const h = await page.evaluate(hitsInPage, known);
  for (const k of h.hit) known[k] = id;
  for (const k of h.all) log.all.add(k);
  for (const k of h.untestable) log.untestable.add(k);
  await page.evaluate(cascadeRulesInPage);
  for (const [k, { p, w }] of Object.entries(await page.evaluate(winsInPage))) {
    const rec = (log.wins[k] ??= { p, w: [] });
    for (const x of w) if (!rec.w.includes(x)) rec.w.push(x);
  }
  await page.screenshot({
    path: join(out, id + '.png'),
    fullPage,
    animations: 'disabled',
    caret: 'hide',
    mask: ignoreSelectors.map((s) => page.locator(s)),
    // 截图那一下把这些藏起来（只影响截图，上面导出的样式不受影响）
    style: screenshotMask.map((s) => s + ' { visibility: hidden !important; }').join('\n'),
  });
}

/** 一种模式的截图和记录：每个状态截图取样式；离开页面前收一次 CSS 覆盖率（离开后 Chrome 不再报那一页的） */
const captureHandler = (passDir) => async (mode, page, { setup }) => {
  const out = join(passDir, mode);
  mkdirSync(out, { recursive: true });
  const coverage = [];
  const sink = { out, known: {}, log: { all: new Set(), untestable: new Set(), wins: {} } };
  const collect = async () => {
    const cov = await page.coverage.stopCSSCoverage().catch(() => []);
    for (const c of cov) coverage.push({ url: c.url, total: c.text.length, ranges: c.ranges });
  };
  await page.coverage.startCSSCoverage();
  return {
    scene: (p, s) => capture(p, sink, s.id, { fullPage: !s.act }),
    leave: async () => {
      await collect();
      await page.coverage.startCSSCoverage();
    },
    finish: async () => {
      await collect();
      // 准备阶段的覆盖率和命中另存，免得被正式那一轮覆盖
      const prefix = setup ? '_setup' : '';
      writeFileSync(join(out, prefix + '_coverage.json'), JSON.stringify(coverage));
      const { known, log } = sink;
      const hits = { hit: known, all: [...log.all], untestable: [...log.untestable], wins: log.wins };
      writeFileSync(join(out, prefix + '_hits.json'), JSON.stringify(hits));
    },
  };
};

async function pass(passDir) {
  const { status, seconds, day } = await runPass({
    dir,
    port,
    modes,
    only,
    reuseBuild,
    makeHandler: captureHandler(passDir),
  });
  writeFileSync(join(passDir, '_status.json'), JSON.stringify({ day, ...status }, null, 1));
  const bad = failedLines(status);
  const count = Object.values(status).reduce((a, s) => a + Object.keys(s).length, 0);
  console.log(
    `${passDir}：业务日 ${day}，${count} 个状态，用了 ${seconds} 秒` +
      (bad.length ? `，造不出来 ${bad.length} 个：\n  ` + bad.join('\n  ') : ''),
  );
}

// ---------- 入口 ----------
mkdirSync(dir, { recursive: true });
/** 这一遍的目录：上一次留下的先清掉 */
const fresh = (name) => {
  rmSync(join(dir, name), { recursive: true, force: true });
  return join(dir, name);
};
if (command === 'baseline') {
  await pass(fresh('baseline'));
  if (!args.includes('--once')) {
    await pass(fresh('baseline-2'));
    const unstable = await computeUnstable(join(dir, 'baseline'), join(dir, 'baseline-2'), MODES);
    writeFileSync(join(dir, 'baseline', '_unstable.json'), JSON.stringify(unstable, null, 1));
    const n = Object.values(unstable).reduce((a, m) => a + Object.keys(m).length, 0);
    console.log(
      `基线存好了：${join(dir, 'baseline')}；两遍之间会变的状态 ${n} 个，已记成抖动，对比时跳过。`,
    );
  } else console.log(`基线存好了（只跑了一遍，没算抖动）：${join(dir, 'baseline')}`);
} else {
  if (command === 'compare') await pass(fresh('current'));
  const n = await compare({ dir, MODES, modeCount: modes.length });
  process.exitCode = n ? 1 : 0;
}
