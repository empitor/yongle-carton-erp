// 样式比对（style-compare.mjs）的“跑一遍”：构建、起隔离实例、
// 每种模式开一个 Chrome、登录、逐个状态打开页面做动作，到了那个样子交给调用方截图取样式。
// 页面和状态清单在 style-scenes.mjs。时钟在 style-clock.mjs：浏览器和服务端都定在业务日中午。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { clockAnchor, fakeDate } from './style-clock.mjs';
import { loginScenes, scenes, setupActions, setupScenes, screenshotMask } from './style-scenes.mjs';
import { spawnServer, stopChild } from './processes.mjs';
import { sweepLeftovers } from './temp-dirs.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = fileURLToPath(new URL('./', import.meta.url));

const desktop = (label, width, height, colorScheme) => ({ label, width, height, colorScheme });
const phone = (label, colorScheme) => ({
  ...desktop(label, 390, 844, colorScheme),
  isMobile: true,
  hasTouch: true,
});
/** 模式：电脑 1440、手机 390 各浅深两种；1366、1024、800 三档只跑浅色（701～1439 之间的断点，800 管 701～1023 那档） */
export const MODES = {
  'desktop-light': desktop('电脑浅色', 1440, 900, 'light'),
  'desktop-dark': desktop('电脑深色', 1440, 900, 'dark'),
  'mobile-light': phone('手机浅色', 'light'),
  'mobile-dark': phone('手机深色', 'dark'),
  'w1366-light': desktop('1366 宽浅色', 1366, 768, 'light'),
  'w1024-light': desktop('1024 宽浅色', 1024, 768, 'light'),
  'w800-light': desktop('800 宽浅色', 800, 900, 'light'),
};

/** 命令行：--名字 值 */
export function readOptions(args, defaultPort) {
  const option = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
  return {
    option,
    port: option('--port', defaultPort),
    only: option('--only') ? new RegExp(option('--only')) : null,
    modes: (option('--modes') || Object.keys(MODES).join(','))
      .split(',')
      .filter((m) => MODES[m]),
    reuseBuild: args.includes('--reuse-build'),
  };
}

export const firstLine = (e) =>
  String(e.message || e)
    .split('\n')[0]
    .slice(0, 160);

// ---------- 起实例 ----------
/** 构建到 work/dist（--reuse-build 且已有就不再构建，只在调场景时用），起 server.mts，服务端的钟定在 anchor */
async function buildAndServe({ work, port, anchor, reuseBuild }) {
  const dist = join(work, 'dist');
  const keep = reuseBuild && existsSync(join(dist, 'index.html'));
  for (const d of ['localappdata', 'config', ...(keep ? [] : ['dist'])])
    rmSync(join(work, d), { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  const env = {
    ...process.env,
    UI_CHECK_DIR: work.replaceAll('\\', '/'),
    UI_CHECK_PORT: port,
    UI_CHECK_DOMAIN_PORT: '0',
    UI_CHECK_REMOTE: '',
    LOCALAPPDATA: join(work, 'localappdata'),
    ERP_CONFIG_DIR: join(work, 'config'),
    DB_PATH: join(work, 'never-used.sqlite'),
  };
  const alive = () =>
    fetch(`http://127.0.0.1:${port}/api/auth/state`).then(
      () => true,
      () => false,
    );
  if (await alive())
    throw new Error(`端口 ${port} 已被占用，先关掉上一个实例，或用 --port 换一个。`);
  sweepLeftovers();
  if (!keep) {
    const vite = join(root, 'node_modules/vite/bin/vite.js');
    const built = spawnSync(process.execPath, [vite, 'build', '--outDir', dist, '--emptyOutDir'], {
      cwd: root,
      env,
      encoding: 'utf8',
      maxBuffer: 1 << 26,
    });
    if (built.status !== 0)
      throw new Error(
        '构建失败：\n' + (built.stdout + built.stderr).split('\n').slice(-15).join('\n'),
      );
  }
  const clock = pathToFileURL(join(here, 'style-clock.mjs')).href + '?at=' + anchor;
  const server = spawnServer({ cwd: work, env, stdio: ['ignore', 'ignore', 'ignore'] }, [clock]);
  // 机器忙时（几路同时跑）起实例要一分半以上，等到三分钟
  for (let i = 0; i < 180 && !(await alive()); i++) await new Promise((r) => setTimeout(r, 1000));
  // 停的时候让实例自己退出（关库、删它的临时目录），不强行结束
  if (!(await alive())) {
    await stopChild(server);
    throw new Error('隔离实例没有启动');
  }
  return () => stopChild(server);
}

// ---------- 等页面停稳 ----------
/** 动画停住：有限次的直接放完，循环的停在开头 */
const finishAnimations = (page) =>
  page.evaluate(() => {
    for (const a of document.getAnimations()) {
      try {
        if (a.effect?.getComputedTiming?.().iterations === Infinity) {
          a.pause();
          a.currentTime = 0;
        } else a.finish();
      } catch {
        /* 有的动画不让停，跳过 */
      }
    }
  });
/** 页面上各元素的位置大小、行内的位移和透明度（脚本带动的动画写在行内，比如手机顶栏跟着滚动收起）。
 *  截图时藏起来的（右下角的小人一直在动）不算 */
const stillness = (page) =>
  page.evaluate((masked) => {
    const skip = new Set(masked.flatMap((s) => [...document.querySelectorAll(s + ', ' + s + ' *')]));
    const out = [scrollX, scrollY];
    for (const el of document.querySelectorAll('body *')) {
      if (skip.has(el)) continue;
      const r = el.getBoundingClientRect();
      out.push(Math.round(r.x * 2), Math.round(r.y * 2), Math.round(r.width * 2), Math.round(r.height * 2));
      if (el.style?.transform || el.style?.opacity) out.push(el.style.transform, el.style.opacity);
    }
    return out.join(',');
  }, screenshotMask);
/** 等页面停稳：网络空下来、动画放完、鼠标挪开，再每 150 毫秒看一次，连着两次一样才算停稳（最多等 3 秒） */
export async function settle(page) {
  await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  await page.waitForTimeout(300);
  await page.mouse.move(0, 0).catch(() => {});
  let last = '';
  for (let i = 0; i < 20; i++) {
    await finishAnimations(page);
    const now = await stillness(page);
    if (now === last) break;
    last = now;
    await page.waitForTimeout(150);
  }
}

// ---------- 一种模式 ----------
async function attempt(fn) {
  try {
    await fn();
    return 'ok';
  } catch (e) {
    return '造不出来：' + firstLine(e);
  }
}

/** 每个状态开始前清掉本地存储和会话存储，只留着主题（无障碍检查 a11y-shard.mjs 也用） */
export const clearStorageKeepTheme = (page) =>
  page.evaluate((key) => {
    const theme = localStorage.getItem(key);
    localStorage.clear();
    sessionStorage.clear();
    if (theme) localStorage.setItem(key, theme);
  }, 'zhixu-erp.theme');

/** 一个状态：清掉本地存储、离开再进来、做动作，交给 handler.scene */
async function oneScene(page, s, { base, handler }) {
  await clearStorageKeepTheme(page);
  // 只差 # 后面的地址，goto 不会重新加载，上一个状态打开的菜单、详情会留着；先离开再进来
  await handler.leave?.(page);
  // 打印的状态（style-scenes-more.mjs 的 printScenes）换成了打印媒体，换回屏幕
  await page.emulateMedia({ media: null });
  await page.goto('about:blank');
  await page.goto(base + (s.hash || '#'));
  await page.locator('.shell').waitFor({ timeout: 10000 });
  await settle(page);
  if (s.act) await s.act(page);
  await handler.scene(page, s);
}

/** 登录前的状态（登录页、记住了账号的登录页）：这一步之后清掉本地存储，再登录 */
async function loginScene(page, s, { base, handler }) {
  try {
    await page.goto(base);
    await page.locator('.login-screen').waitFor();
    if (s.act) await s.act(page);
    await handler.scene(page, s);
  } finally {
    await page.evaluate(() => localStorage.clear()).catch(() => {});
  }
}

/** 一种模式（电脑/手机、浅色/深色、几种宽度）里把一组状态都过一遍，结果记进 status[mode] */
async function runMode(pass, mode, list, { setup = false } = {}) {
  const { base, status, makeHandler, only, anchor, openChrome, login } = pass;
  const { label, ...device } = MODES[mode];
  const { context, page } = await openChrome({ ...device, deviceScaleFactor: 1, reducedMotion: 'reduce' });
  // lib.mjs 一开就录 trace（流程出错时回放用），这里用不上，一遍几百个状态录下来又慢又占内存
  await context.tracing.stop().catch(() => {});
  await context.addInitScript(fakeDate, anchor);
  const handler = await makeHandler(mode, page, { setup });
  const st = (status[mode] ??= {});
  const wanted = (s) => !only || only.test(s.id) || s.always;
  const ctx = { base, handler };
  try {
    if (!setup)
      for (const s of loginScenes.filter(wanted)) st[s.id] = await attempt(() => loginScene(page, s, ctx));
    await login(page, '虚构管理员', base).catch(async (e) => {
      const shot = join(pass.dir, `登录失败-${mode}.png`);
      await page.screenshot({ path: shot }).catch(() => {});
      throw new Error(`${mode} 登录失败（现场 ${shot}）：${firstLine(e)}`);
    });
    for (const s of list) {
      if (s.modes && !s.modes.includes(mode)) continue;
      if (wanted(s)) st[s.id] = await attempt(() => oneScene(page, s, ctx));
    }
    if (setup)
      for (const [name, act] of setupActions) {
        const r = await attempt(() => act(page));
        if (r !== 'ok') st[name] = r.replace('造不出来', '没做成');
      }
  } finally {
    await handler.finish?.();
    await context.close();
  }
}

/**
 * 跑一遍：起实例 → 准备阶段（只在电脑浅色里：未启用财务的样子、启用窗，再启用财务、给助手留一段对话）
 * → 各模式同时跑全部状态。makeHandler(mode, page, { setup }) 给每种模式一个 { scene, leave?, finish? }。
 * 返回 { status: { 模式: { 状态: 'ok' 或原因 } }, seconds }
 */
export async function runPass({ dir, port, modes, only, reuseBuild, makeHandler }) {
  process.env.UI_CHECK_PORT = port;
  const { openChrome, login, businessDay } = await import('./lib.mjs');
  const day = businessDay();
  const anchor = clockAnchor(day);
  const base = `http://127.0.0.1:${port}/`;
  const stop = await buildAndServe({ work: join(dir, 'instance'), port, anchor, reuseBuild });
  const status = {};
  const started = Date.now();
  const pass = { dir, base, status, makeHandler, only, anchor, openChrome, login };
  try {
    const setupList = setupScenes.map((s) => ({ ...s, always: true }));
    await runMode(pass, 'desktop-light', setupList, { setup: true });
    const setupStatus = status['desktop-light'];
    delete status['desktop-light'];
    await Promise.all(modes.map((m) => runMode(pass, m, scenes)));
    status['desktop-light'] = { ...setupStatus, ...status['desktop-light'] };
  } finally {
    await stop();
  }
  // 钟定在开跑时那个业务日，中途过了北京时间零点也照旧按这一天
  return { status, seconds: Math.round((Date.now() - started) / 1000), day };
}

/** 造不出来的状态，一行一个 */
export const failedLines = (status) =>
  Object.entries(status).flatMap(([m, s]) =>
    Object.entries(s)
      .filter(([, v]) => v !== 'ok')
      .map(([id, v]) => `${m} ${id} ${v}`),
  );
