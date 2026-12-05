// 界面实测：构建到临时目录，起隔离实例，用无头 Chrome 走主要流程。截图留在输出的临时目录里。
// 需要本机装了 Chrome，或设置 CHROME_PATH。不碰 data/、backups/ 和正式实例，也不覆盖项目的 dist。
//
// 用法：
//   npm run test:ui                     全部流程（发布前跑）
//   npm run test:ui -- production mobile 只跑这几组；写组名、组里任一流程名或系列名（a11y 是三片）都行
//   npm run test:ui -- --list           列出各组
//   npm run test:ui -- --port 4201 production  端口从 4201 起（几路同时跑时各用各的一段）
// 各组用自己的实例和两个端口（默认 3201 起，不占预览用的 3199/3198）：本机入口是起始端口 + 组的序号，
// 从域名访问的入口再往后排一轮（起始端口 + 组数 + 组的序号）。默认同时跑 6 组（UI_CHECK_JOBS 改）。
// 每组的输出边跑边写进截图目录的 group-<组名>.log，服务端输出写进 group-<组名>-server.log；
// 流程中途出错时 lib.mjs 在截图目录留 FAIL-<流程>-N.png 和 trace（npx playwright show-trace 回放）。
// 截图目录在系统临时目录里（erp-ui-check-p<进程号>-…）：跑完（含出错、Ctrl+C）删掉构建和各组的工作目录，
// 截图、日志、trace 留一天，之后由下次启动时的清残留删（temp-dirs.mjs）。
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { outputWorkParts, ownTempDir, removeDir, sweepLeftovers } from './temp-dirs.mjs';
import { spawnServer, stopChild } from './processes.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = fileURLToPath(new URL('./', import.meta.url));
/** 正在跑的隔离实例和流程：run.mjs 被 Ctrl+C、结束进程时先停掉它们再退出 */
const children = new Set();
function track(child) {
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}

// 同一组的流程按顺序共用一个实例的状态；不同组互不相干。财务各组开头用接口自己准备前置数据，不依赖别的组。
// 按大约用时从长到短排：同时跑的组数少于组数时，长的先开跑。
// 新加的 flow-*.mjs 要写进某一组，不然永远不跑（tests/checks/ui-check-groups.test.mjs 查）。
export const groups = [
  { name: 'finance-close', flows: ['closing'], about: '撤销核销和收款、银行流水、发票、保证金、费用、工资、成本计提结转结账报表反结账、压款利息和逾期' },
  { name: 'finance', flows: ['basics', 'ledger'], about: '启用财务、资金账户、账期、各页签；补税、生成凭证、提交审核记账、收款核销、叫法' },
  { name: 'spirits', flows: ['spirits', 'web', 'speech', 'enter-send'], about: '助手悬浮球和聊天窗；联网过程（状态行、先说的那句、来源）；代码没加载完就点助手也能打开；语音输入录音（假麦克风，连录两次）；输入框回车发送、Shift+回车换行、输入法选字和手机上回车不发送；发送那一排五样同高对齐、输入框默认一行字多了长高、提示字不被截（含浮动窗口最窄）；待发附件区和附件预览' },
  { name: 'mobile', flows: ['mobile', 'app-bridge'], about: '手机宽度；安卓 App 通道：没登录先接通、登录后分享进 AI 导入，几 MB 的文件，超 10MB 不上传，纯财务账号被回绝；返回键按层级（含筛选浮层）；导出订货单经通道保存，存好才改状态、没存成不改；顶栏收起、滑到头只拉伸内容区' },
  { name: 'settings', flows: ['settings'], about: '设置页签、三家机器人已连接、数据管理报错位置、修改历史叫法、批量归档提示、AI 导入导航数字、全站深色和窄窗口' },
  { name: 'finance-more', flows: ['finance-more'], about: '带期初启用、票据到期、预算、员工借款、资产处置、蓝票红票' },
  { name: 'finance-year', flows: ['year-end'], about: '启用在上一年 12 月：凭证页新建到记账、蓝票确认后红票在确认窗确认、计提成本结转损益和年度利润、12 月结账、下一年 1 月能记账' },
  { name: 'finance-scenes', flows: ['scenes'], about: '已送货未开票、利息接着算、启用前单据、派生凭证撤回和红字冲销；被更正替代的单据说明、同一单号相邻、其他支出的对方科目' },
  { name: 'operations', flows: ['operations', 'shipping', 'display', 'remote', 'stock', 'corrections', 'order-export'], about: '新订单、完工入库、到货更正、退货撤销、助手删除卡片、网关出错、域名模式超级管理员；新建采购单到登记到货、安排送货到导出并出库、出入库和盘点；送货、完工更正和说明编辑（数据管理里也一样）；到货详情同一库存品两行各自的入库数和流水；订货单导出时单据被改要重读、已订货混选要按原订货单、整份重新导出，助手导出自动下载、文件过期、导出订货单确认后才改状态' },
  { name: 'access', flows: ['permission', 'cashier', 'supermode'], about: '业务员看不到财务、设置只有单据模板、自己的记忆照常管，出纳账号；从域名访问改账号和设置要先进超级管理员模式（电脑、手机宽度，横幅图标不挤扁），只读账号没有设置；业务员、只读账号的今日页不发到期提醒请求' },
  { name: 'production', flows: ['production', 'overview', 'production-page', 'batches', 'product-editor', 'combobox'], about: '附属品、筛选、订单编辑窗明细和读失败后的“重试”、安排生产、登记完工窗；今日页规格对不上的订单只出现一次；成品批次块和批次备注；产品编辑窗所属客户锁定、能选、读失败，同名确认后按钮换字；可搜索下拉各行一样高、第二列对齐（电脑、手机 375）' },
  { name: 'account', flows: ['account', 'busy', 'filing'], about: '账号、改密、登录（“自动登录”的勾只在从域名访问时有）；服务器正忙时自动再试一次；从域名访问时最底部的备案号（安卓 App、Windows 客户端里不显示）' },
  { name: 'records', flows: ['intake', 'records'], about: '收件箱标为已处理和恢复、文件转订单、AI 导入改一格后导入订单；新建客户和供应商、归档页恢复、初始化业务数据（确认窗输错密码被拒、输对才清；最后一步，真清空）' },
  // 无障碍检查一张清单分三片（a11y-shard.mjs 轮流分），写 a11y 三组一起跑
  ...[1, 2, 3].map((n) => ({
    name: 'a11y-' + n,
    series: 'a11y',
    flows: ['a11y-' + n],
    about: `无障碍检查（axe）第 ${n} 片：登录页、各列表页、详情、弹窗和样式比对登记的状态（电脑浅色、手机、深色）轮流分三片，登记（a11y-known.json）之外的违规算失败`,
  })),
];
/** 流程名对应的脚本文件（和本文件在同一目录） */
export const flowFile = (flow) => 'flow-' + flow + '.mjs';

/** 按命令行挑组：--list 列出后退出；写了不认识的组名、流程名报错退出 */
function pickGroups(args) {
  if (args.includes('--list')) {
    for (const g of groups) console.log(g.name.padEnd(15) + g.flows.join(', ').padEnd(24) + '  ' + g.about);
    process.exit(0);
  }
  const wanted = args.filter((a, i) => !a.startsWith('-') && args[i - 1] !== '--port');
  // 组名、组里的流程名、系列名（几组合成一个系列，例如 a11y）都认
  const matches = (g, w) => g.name === w || g.series === w || g.flows.includes(w);
  const unknown = wanted.filter((w) => !groups.some((g) => matches(g, w)));
  if (unknown.length) {
    console.error('没有这个流程：' + unknown.join('、') + '。用 --list 看有哪些。');
    process.exit(1);
  }
  return wanted.length ? groups.filter((g) => wanted.some((w) => matches(g, w))) : groups;
}

// 3201 以下留给预览（3199/3198/3197）和样式比对（3195），a11y 流程也靠这条认出隔离实例
const lowestPort = 3201;
/** 起始端口：--port 端口，不写从 3201 起；写错或低于 3201 报错退出 */
function firstPort(args) {
  const at = args.indexOf('--port');
  if (at < 0) return lowestPort;
  const port = Number(args[at + 1]);
  if (!Number.isInteger(port) || port < lowestPort || port > 65535) {
    console.error(`--port 后面写起始端口，${lowestPort} 到 65535，例如 --port 4201。`);
    process.exit(1);
  }
  return port;
}

const seconds = (from) => Math.round((Date.now() - from) / 1000) + ' 秒';
const alive = (port) => fetch(`http://127.0.0.1:${port}/api/auth/state`).then(() => true, () => false);
async function runGroup(group, { port, domainPort }, { dir, baseEnv }) {
  // 每组自己的配置目录和本地数据目录，同时跑的实例互不影响；截图都放在同一个目录里，文件名前缀各不相同。
  const own = join(dir, 'group-' + group.name);
  mkdirSync(own, { recursive: true });
  const log = join(dir, 'group-' + group.name + '.log');
  const write = (text) => appendFileSync(log, text);
  const env = {
    ...baseEnv,
    UI_CHECK_PORT: String(port),
    UI_CHECK_DOMAIN_PORT: String(domainPort),
    LOCALAPPDATA: join(own, 'localappdata'),
    ERP_CONFIG_DIR: join(own, 'config'),
    DB_PATH: join(own, 'never-used.sqlite'),
  };
  // 端口上已有别的实例时，连上去会测到旧数据，直接报错。
  if (await alive(port)) return { group, output: '', problems: [`端口 ${port} 已被占用，请先关掉上一个实测实例。`] };
  const from = Date.now();
  const serverLog = createWriteStream(join(dir, 'group-' + group.name + '-server.log'));
  const server = track(spawnServer({ cwd: dir, env }));
  server.stdout.pipe(serverLog);
  server.stderr.pipe(serverLog);
  const problems = [];
  let output = '';
  try {
    let up = false;
    for (let i = 0; i < 90 && !up && server.exitCode === null; i++) {
      up = await alive(port);
      if (!up) await new Promise((r) => setTimeout(r, 1000));
    }
    if (!up) return { group, output, problems: ['隔离实例没有启动，服务端输出见 ' + join(dir, 'group-' + group.name + '-server.log')] };
    for (const flow of group.flows) {
      const file = flowFile(flow);
      const flowFrom = Date.now();
      write(`\n── ${file} ──\n`);
      const { code, signal, text } = await new Promise((resolve) => {
        const child = track(spawn(process.execPath, [join(here, file)], { env }));
        let text = '';
        // UI_CHECK_TIMES=1 时每行前面标上流程开始后的秒数，找慢在哪一步
        const add = (b) => {
          const chunk = process.env.UI_CHECK_TIMES
            ? String(b).replace(/^(?=.)/gm, () => `[${String(Math.round((Date.now() - flowFrom) / 1000)).padStart(3)}s] `)
            : String(b);
          text += chunk;
          write(chunk);
        };
        child.stdout.on('data', add);
        child.stderr.on('data', add);
        child.on('close', (code, signal) => resolve({ code, signal, text }));
      });
      output += `\n── ${file}（${seconds(flowFrom)}）──\n` + text;
      // 被系统杀掉时 code 是 null，也算没跑完；附上最后 20 行，免得终端截断时看不到原因
      if (code !== 0)
        problems.push(
          file + ' 中途失败' + (signal ? '（进程被 ' + signal + ' 终止）' : '') + '，日志 ' + log + '：\n    ' +
            text.trimEnd().split('\n').slice(-20).join('\n    '),
        );
      for (const line of text.split('\n'))
        if (/ERR: |dialog error|still open|costing err/.test(line)) problems.push(file + '：' + line.trim());
    }
  } finally {
    // 让实例自己退出（关库、删它的临时目录），不强行结束
    await stopChild(server);
    serverLog.end();
  }
  return { group, output, problems, took: seconds(from) };
}

async function main(args) {
  const picked = pickGroups(args);
  const start = firstPort(args);
  sweepLeftovers();
  const dir = ownTempDir('output');
  process.on('exit', () => outputWorkParts(dir).forEach(removeDir));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.once(signal, async () => {
      await Promise.all([...children].map(stopChild));
      process.exit(130);
    });
  const started = Date.now();
  const baseEnv = { ...process.env, UI_CHECK_DIR: dir.replaceAll('\\', '/'), UI_CHECK_REMOTE: '' };
  const vite = join(root, 'node_modules/vite/bin/vite.js');
  const built = spawnSync(process.execPath, [vite, 'build', '--outDir', join(dir, 'dist'), '--emptyOutDir'], {
    cwd: root,
    env: baseEnv,
    stdio: 'ignore',
  });
  if (built.status !== 0) throw new Error('构建失败');
  console.log('构建用了 ' + seconds(started) + '，开始跑：' + picked.map((g) => g.name).join('、') + '\n日志和截图：' + dir);

  // 默认同时跑 6 组，其余排队、长的组先跑：12 组全开每组慢一倍多、机器忙时会超时，6 组总用时差不多、稳得多
  const jobs = Math.max(1, Number(process.env.UI_CHECK_JOBS) || 6);
  const queue = picked.map((group) => {
    const at = groups.indexOf(group);
    return { group, ports: { port: start + at, domainPort: start + groups.length + at } };
  });
  const results = [];
  await Promise.all(
    Array.from({ length: Math.min(jobs, queue.length) }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const result = await runGroup(next.group, next.ports, { dir, baseEnv });
        // 一组跑完整段输出，几组的日志不交错
        process.stdout.write(`\n════ ${result.group.name}（${result.took || '未跑完'}）════` + result.output + '\n');
        results.push(result);
      }
    }),
  );
  const problems = results.flatMap((r) => r.problems.map((p) => r.group.name + ' / ' + p));
  console.log('\n截图目录：' + dir);
  console.log('共用了 ' + seconds(started) + '：' + results.map((r) => r.group.name + ' ' + (r.took || '-')).join('，'));
  if (problems.length) {
    console.error('有 ' + problems.length + ' 处问题：\n' + problems.join('\n'));
    process.exitCode = 1;
  } else console.log('界面实测通过');
}

// 被守卫测试引来读组表时不跑
if (import.meta.main) await main(process.argv.slice(2));
