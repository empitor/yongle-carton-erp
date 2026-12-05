// 界面实测各脚本建在系统临时目录里的目录（Chrome 配置、隔离实例、预览、流程输出），名字里带建它的进程号：
// erp-<种类>-p<进程号>-<随机六位>。用完就删：各脚本在进程退出时删自己的（正常结束、出错、process.exit 都会走到）；
// 被强行结束的（Windows 上结束进程、按进程树结束都是强行的，退出处理不跑）留下的，下次 run.mjs、preview.mjs、shot.mjs、
// 样式比对启动时由 sweepLeftovers 按名字里的进程号认出主人已经不在的再删。名字不带进程号的（别的脚本、改这条之前留下的）不认、不删。
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** 种类和目录名前缀 */
const KINDS = { chrome: 'erp-chrome-', server: 'erp-ui-server-', preview: 'erp-ui-preview-', output: 'erp-ui-check-' };
const OWNED = /^erp-(chrome|ui-server|ui-preview|ui-check)-p(\d+)-[A-Za-z0-9]{6}$/;
/** 流程输出（截图、日志、trace）在 run.mjs 结束后留一天给人看；别的种类主人一不在就删 */
export const KEEP_OUTPUT_MS = 24 * 3600_000;

/** 建一个归这个进程的临时目录。kind：chrome、server、preview、output；root 只给测试换位置 */
export function ownTempDir(kind, root = tmpdir()) {
  if (!KINDS[kind]) throw new Error('没有这种临时目录：' + kind);
  return mkdtempSync(join(root, `${KINDS[kind]}p${process.pid}-`));
}

/** 删目录：Windows 上杀毒、刚退出的 Chrome 会短暂占住文件，重试几次；还删不掉就留给下次启动时清，返回删掉没有 */
export function removeDir(path) {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return true;
  } catch {
    return false;
  }
}

const atExit = new Set();
const removeAll = () => {
  for (const path of atExit) removeDir(path);
};
/**
 * 进程退出时删掉。每次调用都把这条退出处理挪到最后：Playwright 起浏览器时才挂上它自己的退出处理（结束 Chrome），
 * 排在它后面，Chrome 已经结束，配置目录才删得掉。
 */
export function removeAtExit(path) {
  atExit.add(path);
  process.off('exit', removeAll);
  process.on('exit', removeAll);
}

/** run.mjs 输出目录里干完活就没用的部分：构建（dist）和各组的工作目录（group-<组名>/）；截图、日志、trace 不算 */
export const outputWorkParts = (dir) =>
  readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && (e.name === 'dist' || e.name.startsWith('group-')))
    .map((e) => join(dir, e.name));

/** 进程还在不在：signal 0 只探不杀；没权限探（EPERM）说明在 */
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** 主人不在了的一个目录：流程输出先删干活的部分，满 KEEP_OUTPUT_MS（按目录的修改时间）再整个删；返回整个删掉没有 */
function sweepOne(path, kind, now) {
  if (kind === 'ui-check') {
    const young = now - statSync(path).mtimeMs < KEEP_OUTPUT_MS;
    outputWorkParts(path).forEach(removeDir);
    if (young) return false;
  }
  return removeDir(path);
}

/**
 * 清掉上次被强行结束时留下的：名字带进程号、那个进程已经不在的目录。返回整个删掉的目录名。
 * 几个进程同时在清时，别人刚删掉的跳过。
 */
export function sweepLeftovers(root = tmpdir(), now = Date.now()) {
  const removed = [];
  for (const name of readdirSync(root)) {
    const owner = OWNED.exec(name);
    if (!owner || alive(Number(owner[2]))) continue;
    try {
      if (sweepOne(join(root, name), owner[1], now)) removed.push(name);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  return removed;
}
