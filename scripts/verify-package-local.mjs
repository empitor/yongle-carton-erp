// 不打包，在本机把 scripts/linux/verify-package.mjs（装之前验包）整条跑一遍：干净目录启动、建管理员、登录、
// 单据导出、备份、停止、恢复、重置密码。用法：node scripts/verify-package-local.mjs [--keep]
//
// 在系统临时目录搭一个最小的“解压后的发布包”：程序文件照 scripts/release-files.mjs 复制，页面用 vite 构建进 dist/，
// node_modules 链接到本项目的（含开发依赖，比真包多），本机 Node 复制进 runtime/node/，写上 .release-package 标记。
// 然后用包里的 Node 在包目录里跑验包脚本。全部是临时目录里的虚构数据，不连正式实例，不碰本机的 ERP 数据。
// 和真包的差别：依赖不是 npm ci --omit=dev 装的、没跑发布扫描和类型检查；这些由 npm run package 自己管。
// --keep 留下临时目录，可以在包目录里直接重跑 runtime/node/node --import tsx scripts/linux/verify-package.mjs
// （默认跑完删掉；验包脚本自己的临时目录照它的写法留着，路径在它输出的 directory 里）。
// 机器很忙时服务启动可能超过启动器等的 30 秒（scripts/start-system.mjs），报“隔离服务启动超时”，闲下来再跑。
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { releaseFiles } from './release-files.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const windows = process.platform === 'win32';
const keep = process.argv.includes('--keep');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const base = mkdtempSync(join(tmpdir(), 'erp-verify-package-'));
const stage = join(base, 'package');
const modules = join(stage, 'node_modules');
const step = (text) => console.log('\n== ' + text);
console.log('源码目录：' + root + '\n临时的包目录：' + stage);

/** 跑一个命令，失败就停 */
function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.status !== 0) throw new Error(`${args.at(-1) ?? command} 失败（退出码 ${result.status}）`);
}

try {
  step('复制程序文件（scripts/release-files.mjs）');
  for (const item of releaseFiles) cpSync(join(root, item), join(stage, item), { recursive: true });

  step('构建页面');
  // 和 package-release.mjs 一样放项目内临时目录：Windows 的 %TEMP% 可能没有权限，vite 会在编译阶段失败
  const buildTemp = mkdtempSync(join(root, '.build-tmp-'));
  try {
    const vite = join(root, 'node_modules/vite/bin/vite.js');
    const args = [vite, 'build', '--outDir', join(stage, 'dist'), '--emptyOutDir', '--configLoader', 'runner'];
    run(process.execPath, args, { cwd: root, env: { ...process.env, TMP: buildTemp, TEMP: buildTemp } });
  } finally {
    rmSync(buildTemp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }

  step('链接依赖、复制 Node ' + process.version);
  symlinkSync(join(root, 'node_modules'), modules, windows ? 'junction' : 'dir');
  const nodeDir = windows ? dirname(process.execPath) : resolve(dirname(process.execPath), '..');
  const runtime = join(stage, 'runtime/node');
  mkdirSync(runtime, { recursive: true });
  for (const item of windows ? ['node.exe', 'npm.cmd', 'node_modules/npm'] : ['bin/node', 'lib/node_modules/npm'])
    cpSync(join(nodeDir, item), join(runtime, item), { recursive: true });
  if (!windows) symlinkSync('../lib/node_modules/npm/bin/npm-cli.js', join(runtime, 'bin/npm'));
  // 有这个标记，启动器就直接用构建好的页面，不再安装依赖和构建（scripts/start-system.mjs）
  const marker = { version: pkg.version, node: process.version, baseCommit: 'local-verify', sourceSha256: 'local-verify' };
  writeFileSync(join(stage, '.release-package'), JSON.stringify(marker, null, 2) + '\n');

  step('用包里的 Node 跑 scripts/linux/verify-package.mjs');
  const node = join(runtime, windows ? 'node.exe' : 'bin/node');
  run(node, ['--import', 'tsx', join(stage, 'scripts/linux/verify-package.mjs')], { cwd: stage });
  console.log('\n验包脚本在本机搭的包里整条跑通。');
} finally {
  if (keep) console.log('留下了临时目录（包里的 node_modules 链接着本项目的，删之前先拆链接）：' + base);
  else {
    // 先拆依赖的链接再删目录，删目录不会顺着链接删到本项目的 node_modules
    if (existsSync(modules)) unlinkSync(modules);
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}
