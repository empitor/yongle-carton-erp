// 挡板规则（三家共用）：把 AGENTS.md“碰不得的”里能机器判断的几条变成挡板。判断写在本文件、data-commands.mjs
// （命令碰真实数据目录那几条）、instance.mjs（连正式实例）和 script-scan.mjs（写脚本、跑脚本、从文件读进来的）；
// 路径怎么统一和比对在 paths.mjs，命令怎么拆成段和词在 shell-words.mjs。
// 拦（deny）：读写真实数据和本机受保护目录（含连带整个 data/、backups/ 的删除、复制：根目录、通配、git clean -x、git stash -a、
// find -delete、管道删除）、密钥和 .env（含 .env* 这类通配）、覆盖 dist 的构建（grep、echo 里提到的不算）、启动正式服务和动真实数据的维护命令、
// 不经 npm test 直接跑测试、改定下不许改的文件（文件工具和命令行写入都算）、往代码检查里登记豁免。
// 先问（ask）：连正式实例的地址、启停正式实例（本机的停止、服务器上的正式服务）、连真实模型的脚本、改检查的配置；
// 命令前缀清单另在 .claude/settings.json 的 permissions.ask。
// 只拦明确命中的路径和命令。路径按长名比：Windows 的 8.3 短名（ADMINI~1）先展开成长名，两种写法都查。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dataCommandReason } from './data-commands.mjs';
import { runningMention } from './instance.mjs';
import { DATA_RULE, absolute, dataReason, longPath, norm, pathForms, protectedDataDir, segmentMatches } from './paths.mjs';
import { commandSegments, commandName, commandSteps, commandWrites, programOf, shellTokens, unquote } from './shell-words.mjs';
import { expand, unresolved, variableTail, variableValues } from './variables.mjs';

/** 本机数据目录（%LOCALAPPDATA%）下不能碰的目录（小写）和理由 */
const LOCAL_DIRS = {
  zhixuerp: '不能读写 %LOCALAPPDATA%\\ZhixuERP 里的真实数据' + DATA_RULE,
  'erp-real-model-test':
    '不能读、打印或复制真实模型测试实例存密钥的目录（%LOCALAPPDATA%\\erp-real-model-test），命令行里也不写它的路径，preview.mjs 自己拼（.claude/skills/ui-check/SKILL.md“真实模型模式”）。',
  '甬勒erp测试':
    '不能动本机装的桌面测试版（%LOCALAPPDATA%\\甬勒ERP测试），安装验证由人做（apps/desktop/docs/README.md）。',
};
const LOCAL_IN_COMMAND = new RegExp(
  '(?:appdata/+local|%localappdata%|\\$\\{?localappdata\\}?|\\$env:localappdata)/+(' +
    Object.keys(LOCAL_DIRS).join('|') + ')',
);
/** 定下不许改的文件（相对项目根目录，小写）；existing 的只拦改已有的，新加配置库要导出新的基线快照 */
const LOCKED = [
  {
    path: 'tests/fixtures/schema-v20.sql',
    reason: '第 20 版结构快照已发布，不许改；改结构在 modules/core/schema/steps.ts 末尾加编号的升级步骤（.claude/skills/schema-change/SKILL.md）。',
  },
  {
    path: 'tests/fixtures/config-db/',
    existing: true,
    reason: '配置库的基线快照定下以后不许改；改配置库在它规格的 steps 末尾加一步（规矩在 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。',
  },
  {
    path: 'eslint-suppressions.json',
    reason: 'eslint-suppressions.json 已清空，不许往里登记：报错就改代码（docs/架构/代码检查.md“检查是防火墙”）。',
  },
];
/** 检查的配置和模块修复基线（相对项目根目录，小写）：改它可能放宽或关掉自动检查，要用户同意 */
const CHECK_CONFIGS = [
  'eslint.config.js',
  'scripts/eslint-local-rules.mjs',
  'stylelint.config.mjs',
  '.jscpd.json',
  'knip.json',
  'scripts/complexity-baseline.json',
  'scripts/check.mjs',
  'tests/checks/module-baseline/own-tables.json',
  'tests/checks/module-baseline/core-clean.json',
  'tests/checks/module-baseline/own-apis.json',
  'tests/checks/module-baseline/exports.json',
];
/** 本文件所在的项目（<根>/.claude/hooks/ 的上两级） */
const HOOKS_HOME = fileURLToPath(new URL('../..', import.meta.url));

/** 读 Claude 的 Bash、PowerShell 命令前缀，挡板也按这份审批清单判；给的根目录下没有 settings.json 时读本文件所在项目的 */
export function readAskRules(root) {
  const own = join(root, '.claude', 'settings.json');
  const file = existsSync(own) ? own : join(HOOKS_HOME, '.claude', 'settings.json');
  const settings = JSON.parse(readFileSync(file, 'utf8'));
  return settings.permissions.ask.flatMap((rule) => {
    const match = /^(Bash|PowerShell)\(([^()*]+) \*\)$/.exec(rule);
    if (!match) return [];
    return [{ tool: match[1], prefix: match[2].toLowerCase().split(/\s+/) }];
  });
}

/** 统一过的绝对路径碰到的受保护位置：拦下的理由，没碰到返回空串 */
function pathReason(abs, roots) {
  const dir = protectedDataDir(abs, roots);
  if (dir) return dataReason(dir);
  const local = /\/appdata\/local\/([^/]+)/.exec(abs)?.[1];
  if (local && Object.hasOwn(LOCAL_DIRS, local)) return LOCAL_DIRS[local];
  if (/\.pem$/.test(abs)) return '不能读取或改动密钥文件（.pem），密钥不进聊天和日志。';
  if (/\/\.env(\.[a-z0-9_-]+)?$/.test(abs) && !abs.endsWith('/.env.example'))
    return '不能读取或改动 .env，里面是密钥和本机配置，不进聊天和日志；参考字段看 .env.example。';
  return '';
}

/** 文件类工具给的路径：解析成绝对路径后比对（短名写法展开后也比一遍）。 */
export function checkPath(raw, roots, cwd) {
  if (!raw || typeof raw !== 'string') return '';
  return pathForms(absolute(cwd, raw)).map((abs) => pathReason(abs, roots)).find(Boolean) || '';
}

/**
 * 命令会写到的路径（commandWrites 认出的）：同一条命令里赋的变量、认得的环境变量换成值（几个值就出几个）；
 * 还有认不出的变量的原样留着，由 lockedReason、checkConfigReason 按“变量后面那截”看。
 */
export function commandWriteTargets(command, cwd) {
  const raws = commandWrites(command);
  if (!raws.some((raw) => unresolved(norm(raw)))) return raws;
  const values = variableValues(norm(command), cwd, norm(command, true));
  return raws.flatMap((raw) =>
    unresolved(norm(raw)) ? (expand(norm(raw, true), (name) => values.get(name)) ?? [raw]) : [raw]);
}

const VARIABLE_NOTE = '（路径开头的变量挡板认不出，按项目根目录算；不是这里就写成字面路径。）';

/**
 * 写入的路径相对哪个项目根目录：{ rel（小写、正斜杠）, guessed }。开头是认不出的变量的（$R/tests/…、%X%\…），
 * 取变量后面那截、guessed 为真（变量可能就是项目根目录）；不在项目里、别的写法返回 null。
 */
function projectTarget(raw, roots, cwd) {
  if (!raw || typeof raw !== 'string') return null;
  const path = norm(raw);
  if (unresolved(path)) {
    const tail = variableTail(path);
    return tail && !unresolved(tail) ? { rel: tail, guessed: true } : null;
  }
  for (const abs of pathForms(absolute(cwd, raw))) {
    const root = roots.find((r) => abs.startsWith(r + '/'));
    if (root) return { rel: abs.slice(root.length + 1), guessed: false };
  }
  return null;
}

/** 写入定下不许改的文件：拦下的理由；可以写返回空串 */
export function lockedReason(raw, roots, cwd) {
  const target = projectTarget(raw, roots, cwd);
  if (!target) return '';
  const { rel, guessed } = target;
  const hit = LOCKED.find(({ path }) => (path.endsWith('/') ? rel.startsWith(path) : rel === path));
  if (!hit) return '';
  const exists = guessed ? roots.some((root) => existsSync(root + '/' + rel)) : existsSync(absolute(cwd, raw));
  if (hit.existing && !exists) return '';
  return hit.reason + (guessed ? VARIABLE_NOTE : '');
}

/** 写入检查的配置：要用户确认的理由；不是返回空串 */
export function checkConfigReason(raw, roots, cwd) {
  const target = projectTarget(raw, roots, cwd);
  if (!target || !CHECK_CONFIGS.includes(target.rel)) return '';
  return '改 ' + target.rel + ' 可能放宽或关掉自动检查，要用户同意才能改（AGENTS.md“碰不得的”），请用户确认。' +
    (target.guessed ? VARIABLE_NOTE : '');
}

const ENV_REASON = '不能读取或改动 .env，里面是密钥和本机配置，不进聊天和日志；参考字段看 .env.example。';
/** 通配写法（.env*、.e*、.en?，--include=.env* 这类开关的值也算）配得上这几个名字就算会带上 .env */
const ENV_NAMES = ['.env', '.env.local', '.env.production'];
const envMatch = (raw) => {
  const name = unquote(raw.toLowerCase().replace(/^-{1,2}[\w-]+=/, '')).split('/').at(-1);
  return name.startsWith('.') && /[*?[]/.test(name) && ENV_NAMES.some((sample) => segmentMatches(name, sample));
};
/** 只列名字、看大小的程序：通配配上 .env 也只透露文件名（后面接管道的、find 带 -exec 这类动作的不算） */
const ENV_LISTERS = new Set(['ls', 'dir', 'du', 'tree', 'find', 'get-childitem', 'gci']);
const FIND_ACTIONS = /^-(?:exec|execdir|ok|okdir|delete|fprint\w*|fls)$/;
/** 搜索程序：引号包住的正则（grep ".*"、Select-String -Pattern '.*'）不是文件名 */
const SEARCHERS = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'select-string', 'sls']);
/** 搜索程序带值的开关（值不是正则）：短开关区分大小写（grep -A 3 带值、-a 不带），长开关不分 */
const SEARCH_VALUE_SHORT = /^-[ABCmfgtTjMdD]$/;
const SEARCH_VALUE_LONG =
  /^-{1,2}(?:glob|iglob|include|exclude|exclude-dir|type|type-not|max-count|context|after-context|before-context|file|pre|pre-glob|max-depth|replace|path|literalpath|encoding)$/i;

/** 搜索那一段里正则在第几个词：-e、--regexp、-Pattern 的值，没有就是第一个不是开关、也不是开关值的词；认不出返回 -1 */
function patternAt(words, start) {
  const flagged = words.findIndex((word, i) => i >= start && /^(?:-e|--regexp|-pattern)$/i.test(word));
  if (flagged >= 0) return flagged + 1;
  for (let i = start; i < words.length; i++) {
    if (SEARCH_VALUE_SHORT.test(words[i]) || SEARCH_VALUE_LONG.test(words[i])) i += 1;
    else if (!words[i].startsWith('-')) return i;
  }
  return -1;
}

/**
 * 只列名字的程序这一段的输出交给了别的程序：后面接管道（中间隔着 PowerShell 的 ).FullName 这类也算）、写进文件（> l.txt）、
 * 放在 $( )、括号里被外面那段用（整条命令开头的 (Get-ChildItem …).Name 不算）
 */
function handedOn(steps, i, written) {
  if (steps[i].before.endsWith('(') && i > 0) return true;
  if (steps[i].words.some((word) => written.has(norm(word)))) return true;
  for (const { before } of steps.slice(i + 1)) {
    if (/(?:^|[^|])\|(?!\|)/.test(before)) return true;
    if (/[;&\n]/.test(before) || !before.startsWith(')')) return false;
  }
  return false;
}

/**
 * 命令里有配得上 .env 的通配：只列名字的程序（ls、du、find 不带 -exec、Get-ChildItem）输出没交给别的程序的不算（见 handedOn）；
 * 搜索程序引号包住的正则不算。rg 的 --glob、grep 的 --include 照算（rg 的 glob 会盖过忽略规则，真去搜 .env 的内容）。
 * 反引号命令替换不拆段，里面的词去掉反引号再比。
 */
function envGlob(command) {
  const steps = commandSteps(norm(command, true));
  const written = new Set(commandWrites(command).map((path) => norm(path)));
  return steps.some((step, i) => {
    const lower = step.words.map((word) => word.toLowerCase());
    const program = programOf(lower);
    if (ENV_LISTERS.has(program.name) && !handedOn(steps, i, written) && !lower.some((word) => FIND_ACTIONS.test(word)))
      return false;
    const at = program.word ? lower.indexOf(program.word) + 1 : lower.length;
    const gitGrep = program.name === 'git' && program.sub === 'grep';
    const pattern = SEARCHERS.has(program.name) || gitGrep
      ? patternAt(step.words, gitGrep ? lower.indexOf('grep', at) + 1 : at) : -1;
    return step.raws.some((raw, k) => !(k === pattern && /^["']/.test(raw)) && envMatch(raw.replaceAll('`', '')));
  });
}

/** 命令文字里带 ~数字 的路径换成展开短名后的绝对路径，别的原样 */
const longPathsIn = (command, cwd) =>
  command.replace(/[^\s"'`;|&<>(){}=,]*~\d[^\s"'`;|&<>(){}]*/g, (word) => {
    const abs = absolute(cwd, word);
    const long = longPath(abs);
    return long === abs ? word : long;
  });

/** 命令行（Bash / PowerShell / cmd）：按文字匹配，只认明确指向受保护位置的写法；带短名的路径展开后再查一遍。 */
export function checkCommand(command, roots, cwd) {
  if (!command || typeof command !== 'string') return '';
  const reason = commandReason(command, roots, cwd);
  if (reason) return reason;
  const long = longPathsIn(command, cwd);
  return long === command ? '' : commandReason(long, roots, cwd);
}

function commandReason(command, roots, cwd) {
  const text = norm(command);
  const data = dataCommandReason(command, roots, cwd);
  if (data) return data;
  const local = LOCAL_IN_COMMAND.exec(text);
  if (local) return LOCAL_DIRS[local[1]];
  // 密钥：只允许作为 ssh/scp 的 -i 身份文件使用，其他提到 .pem 的命令（cat、复制、读取）都拦。
  for (const m of text.matchAll(/[^\s"'<>|;&]*\.pem\b/g)) {
    const before = text.slice(0, m.index);
    if (!/(?:^|\s)-i\s*["']?$/.test(before))
      return '不能读取、打印或复制密钥文件（.pem），密钥不进聊天和日志。用 ssh 连接时用 -i 指定即可。';
  }
  if (/(?:^|[\s"'=(;|&<>/])\.env(?:\.(?!example\b)[\w-]+)?(?=$|[\s"';|&)<>])/.test(text)) return ENV_REASON;
  if (envGlob(command)) return '通配写法会带上 .env。' + ENV_REASON;
  if (runningMention(command, buildsDist, cwd)) return BUILD_REASON;
  return runReason(text, cwd);
}

export const BUILD_REASON =
  '正式实例可能在运行，这样构建会覆盖它正在用的 dist（AGENTS.md“碰不得的”）。构建检查输出到临时目录：npx vite build --outDir <临时目录> --emptyOutDir。';

/** 一段命令文字会构建到 dist：npm run build、scripts/build.mjs、没指定输出目录的 vite build（grep、echo 这类只读段里提到的不算，见 runningMention） */
export function buildsDist(line) {
  const text = norm(line);
  return /\bnpm(?:\.cmd)?\s+(?:run|run-script)\s+build(?=$|[\s;&|)"'])/.test(text) ||
    /scripts\/build\.mjs/.test(text) ||
    (/\bvite(?:\.js)?["']?\s+build\b/.test(text) && !/--outdir|--out-dir/.test(text));
}

const SERVICE_RULE =
  '会按真实目录启动正式服务（AGENTS.md“碰不得的”）。看代码能不能加载用 npx tsc --noEmit；要起实例用测试实例（.claude/skills/ui-check/SKILL.md）。';
const MAINTENANCE_RULE = '是对真实数据的维护命令（AGENTS.md“碰不得的”），要做请用户自己操作。';
/** 一段命令里用 node、tsx 这类运行器跑脚本 */
const RUNNER = /(?:^|[\s"'(/])(?:node|tsx|bun|deno|ts-node)(?:\.exe|\.cmd)?["']?(?=\s)/;
/** 运行器后面跟着这些入口就拦：正式服务的入口、启动脚本、真实数据的维护脚本 */
const ENTRIES = [
  [/(?<![\w-])server\/index(?:\.[cm]?[jt]s)?(?![\w.-])/, '加载或运行 server/index.ts ' + SERVICE_RULE],
  [/scripts\/(?:start|dev)-system\.mjs/, '运行启动脚本' + SERVICE_RULE],
  [/(?<![\w-])server\/maintenance(?:\.[cm]?[jt]s)?(?![\w.-])/, 'server/maintenance.ts ' + MAINTENANCE_RULE],
];
/** npm 和子命令之间、run 和脚本名之间可以夹 -s、--silent、--loglevel=error 这类开关 */
const NPM_OPTIONS = '(?:\\s+-{1,2}[\\w-]+(?:=\\S*)?)*';
const NPM_RUN = '\\bnpm(?:\\.cmd)?' + NPM_OPTIONS + '\\s+';
const SCRIPT_END = '(?=$|[\\s;&|)"\'])';
const NPM_SCRIPT = new RegExp(
  NPM_RUN + '(?:(start|restart)|(?:run|run-script)' + NPM_OPTIONS +
    '\\s+(start|restart|dev|backup|restore|reset-password|revert-config-upgrades))' + SCRIPT_END,
);
const NPM_STOP = new RegExp(NPM_RUN + '(?:stop|(?:run|run-script)' + NPM_OPTIONS + '\\s+stop)' + SCRIPT_END);
/** 四个数据目录都指到临时目录才能直接跑 --test（AGENTS.md“常用命令”） */
const TEST_DIRS = ['localappdata', 'erp_config_dir', 'db_path', 'erp_backup_dir'].map(
  (name) => new RegExp('(?:^|[\\s;&|("\'])(?:\\$env:)?' + name + '\\s*='),
);

/** 启动正式服务、动真实数据的维护命令、不经 npm test 的测试、往代码检查里登记豁免 */
function runReason(text, cwd) {
  const script = NPM_SCRIPT.exec(text);
  if (script) {
    const name = script[1] || script[2];
    return ['start', 'restart', 'dev'].includes(name)
      ? 'npm ' + (script[1] ? '' : 'run ') + name + ' ' + SERVICE_RULE
      : 'npm run ' + name + ' ' + MAINTENANCE_RULE;
  }
  // 双击启动的脚本和直接跑启动脚本（cmd /c 启动系统.cmd、& .\启动系统.cmd、Start-Process）
  for (const words of commandSegments(text)) {
    const { name, word } = programOf(words);
    if (name === '启动系统' || /scripts\/(?:start|dev)-system\.mjs$/.test(word)) return '运行启动脚本' + SERVICE_RULE;
  }
  const sandboxed = TEST_DIRS.every((dir) => dir.test(text));
  for (const segment of text.split(/[;&|\r\n]+/)) {
    if (!RUNNER.test(segment)) continue;
    const entry = ENTRIES.find(([pattern]) => pattern.test(segment));
    if (entry) return entry[1];
    // 外壳 apps/ 的测试自成一体，不碰 ERP 的数据目录
    const bareTest = /\s--test(?=$|[\s=])/.test(segment) && !sandboxed
      && !/(?:^|[\s"'/])apps\//.test(text) && !/\/apps\//.test(norm(cwd));
    if (bareTest)
      return '直接跑 --test 没把 LOCALAPPDATA、ERP_CONFIG_DIR、DB_PATH、ERP_BACKUP_DIR 四个都指到临时目录，会碰到本机真实数据（AGENTS.md“碰不得的”）。用 npm test -- <测试文件>，它会把数据、配置、备份目录都指进临时目录。';
  }
  if (/--suppress-(?:all|rule)\b/.test(text) && /eslint|npm(?:\.cmd)?\s+run\s+lint/.test(text))
    return 'eslint-suppressions.json 已清空，不许往里登记：报错就改代码（docs/架构/代码检查.md“检查是防火墙”）。';
  return '';
}

const STOP_REASON = '这会停掉本机的正式实例，要用户同意才能做（AGENTS.md“碰不得的”），请用户确认。';
const REAL_MODEL_REASON =
  '这是连真实模型的脚本，会花钱，要用户同意才能跑（AGENTS.md“碰不得的”），请用户确认；自测用假模型（.claude/skills/ui-check/SKILL.md）。';

/** 跑脚本的运行器（npx tsx 跳过 npx 以后也是 tsx） */
const RUNNER_PROGRAMS = new Set(['node', 'tsx', 'bun', 'deno', 'ts-node']);
/**
 * 停本机正式实例、连真实模型（花钱）的命令：要用户确认的理由，三家都由挡板判（前缀清单只认一种写法）。
 * 只看真正跑的程序：npm 跑 stop、双击的停止脚本、运行器跑 server/stop 或带 --yes/--start 的真实模型脚本；搜索里提到的不算。
 */
export function commandAskReason(command) {
  if (!command || typeof command !== 'string') return '';
  for (const { words } of commandSteps(norm(command))) {
    const { name } = programOf(words);
    const text = words.join(' ');
    if ((name === 'npm' && NPM_STOP.test(text)) || name === '停止系统') return STOP_REASON;
    if (!RUNNER_PROGRAMS.has(name)) continue;
    if (/(?<![\w-])server\/stop(?:\.[cm]?[jt]s)?(?![\w.-])/.test(text)) return STOP_REASON;
    // 只认文件名：cd scripts/ui-check 以后 node real-smoke.mjs 也算
    const realModel = /(?:^|[\s"'/])real-(?:smoke|suite|recognition)\.mjs/.test(text);
    if (realModel && /\s--(?:yes|start)(?=$|[\s=])/.test(text)) return REAL_MODEL_REASON;
  }
  return '';
}

/** 程序名后、子命令前带值的开关（git -C 目录、git -c 键=值、npm --prefix 目录、gh -R 仓库），跳过时连值一起跳 */
const VALUE_OPTIONS = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--prefix', '-w', '--workspace', '-r', '--repo']);

/**
 * 每段命令按词匹配审批前缀：npm.cmd、git.exe 等同于无后缀的命令；跳过前置的环境变量赋值和子命令前的开关
 * （git -C . push、npm --save-dev install）；powershell -c "…" 这类引号里的命令另算一段。
 */
export function askReason(command, root) {
  if (!command || typeof command !== 'string') return '';
  const rules = readAskRules(root);
  for (const segment of commandSegments(command)) {
    const words = segment.map((word) => word.toLowerCase());
    let i = 0;
    while (i < words.length && /^[a-z_]\w*=/.test(words[i])) i += 1;
    if (i >= words.length) continue;
    let next = i + 1;
    while (next < words.length && words[next].startsWith('-')) next += VALUE_OPTIONS.has(words[next]) ? 2 : 1;
    const line = [commandName(words[i]), ...words.slice(next)];
    const hit = rules.find(({ prefix }) => prefix.every((part, k) => line[k] === part));
    if (hit)
      return '“' + hit.prefix.join(' ') + '”要用户同意才能做（AGENTS.md“碰不得的”），请用户确认。';
  }
  return '';
}
