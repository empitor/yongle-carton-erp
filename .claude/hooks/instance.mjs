// 连正式实例、启停服务器上的正式服务（先问）的判断（protect-real-data.mjs、script-scan.mjs 用）：哪些写法是正式实例的地址、
// 命令行里哪一段真的会去连、哪些程序只是读和打印。写进脚本再跑、从文件读进来再连的另在 script-scan.mjs。
import { hostname, networkInterfaces } from 'node:os';
import { norm } from './paths.mjs';
import { commandSteps, programOf, substitutions, writableText } from './shell-words.mjs';
import { expandText, variableValues } from './variables.mjs';

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** 这台电脑自己的名字（含 .local）和非回环的 IPv4 地址：从本机名、局域网地址连 3001 也是连正式实例。取不到的不认 */
function localHosts() {
  const hosts = [];
  try {
    const name = hostname().toLowerCase();
    if (name) hosts.push(name, name + '.local');
    for (const list of Object.values(networkInterfaces()))
      for (const { address, family } of list ?? []) if (family === 'IPv4' || family === 4) hosts.push(address);
  } catch {
    // 取不到的（沙箱里读不了网卡）就只认已经取到的和回环地址
  }
  return hosts.map(escape);
}

/**
 * 正式实例的地址（真实数据），只在用户要求时只读查看：127.x.x.x 的各种简写、localhost、0、0.0.0.0、方括号里的 IPv6
 * （[::1]、[::ffff:127.0.0.1] 和本机的局域网 IPv6）、本机名和本机的局域网 IPv4 地址，加 :3001。别的电脑名、拼出来的端口认不出。
 */
const OFFICIAL_INSTANCE = new RegExp(
  '(?<![\\w.-])(?:127(?:\\.\\d{1,3}){0,3}|localhost|0(?:\\.0){0,3}|\\[[0-9a-f:.]+\\]' +
    localHosts().map((host) => '|' + host).join('') + '):3001(?!\\d)',
  'i',
);
/** 服务器上正式服务的启停、开机自启和屏蔽（服务名见 docs/运维/部署.md）：systemctl 前后带选项的、service 写法的都认 */
const OFFICIAL_SERVICE = new RegExp(
  'systemctl(?:\\s+-{1,2}[\\w-]+(?:=\\S+)?)*\\s+' +
    '(?:start|stop|restart|try-restart|reload-or-restart|kill|reload|mask|disable|enable|isolate)' +
    '(?:\\s+-{1,2}[\\w-]+(?:=\\S+)?)*\\s+(?:\\S+\\s+)*yongle-carton-erp\\b' +
    '|\\bservice\\s+yongle-carton-erp(?:\\.service)?\\s+(?:start|stop|restart|reload|force-reload)\\b',
  'i',
);

/** 文字里提到正式实例地址或正式服务的启停 */
export const mentionsInstance = (text) => OFFICIAL_SERVICE.test(text) || OFFICIAL_INSTANCE.test(text);

/** 连正式实例、启停服务器上的正式服务（命令文字或浏览器地址）：要用户确认的理由 */
export function officialInstanceReason(text) {
  if (typeof text !== 'string') return '';
  if (OFFICIAL_SERVICE.test(text))
    return '这是启停服务器上的正式实例，要用户同意才能做（AGENTS.md“碰不得的”），请用户确认。';
  if (!OFFICIAL_INSTANCE.test(text)) return '';
  return '127.0.0.1:3001 是正式实例（真实数据），只在用户要求时只读查看，请用户确认；平时用测试实例（.claude/skills/ui-check/SKILL.md）。';
}

/**
 * 只读、只打印、只比较文字的程序：这一段里只是提到正式实例地址、服务名，不算要连、要启停。
 * 名单外的程序（curl、ssh、plink、wsl、.NET 的类、认不出的工具）遇到这些字样都算要连，照问（只放行认得的，不猜）。
 */
export const READ_ONLY_PROGRAMS = new Set([
  'grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'findstr', 'select-string', 'sls', 'echo', 'printf', 'write-output', 'write-host',
  'cat', 'type', 'get-content', 'gc', 'head', 'tail', 'less', 'more', 'wc', 'sort', 'uniq', 'diff', 'fc', 'compare-object',
  // 只把文字写进文件、排版的（写到哪由写入那几条规则管）
  'tee', 'tee-object', 'set-content', 'add-content', 'out-file', 'out-string', 'out-null', 'select-object', 'sort-object',
  'measure-object', 'format-table', 'format-list',
]);
const READ_ONLY_GIT = new Set(['grep', 'log', 'diff', 'show', 'blame', 'status', 'ls-files', 'shortlog']);
/** git 能借来跑别的程序的配置和开关：-c 这些键、--ext-diff、-O（--open-files-in-pager） */
const GIT_RUNS_PROGRAM = /pager|external|command|editor|alias|textconv|filter|program|helper|fsmonitor|hookspath|askpass|proxy/;
/** 程序前面赋值的环境变量里，会让只读程序去跑别的程序的：GIT_*、分页器（PAGER、MANPAGER）、LESSOPEN 这类、编辑器、askpass 等 */
const LAUNCHING_ENV = /^(?:git_\w+|\w*pager|less\w*|\w*editor|visual|browser|\w*askpass|shell|bash_env|env)=/;
/** 前置赋值会借只读程序跑别的程序：值是空的、开关（LESS=-R）、只读程序（GIT_PAGER=cat）的不算 */
const launches = (assignment) => {
  if (!LAUNCHING_ENV.test(assignment)) return false;
  const first = assignment.slice(assignment.indexOf('=') + 1).trim().split(/\s+/)[0];
  return Boolean(first) && !first.startsWith('-') && !READ_ONLY_PROGRAMS.has(first);
};

/**
 * 一段命令原样的词（带着引号）里会执行的 $( … )、反引号：里面每一段都是只读的才算只读。单引号包住的部分是文字，不找；
 * PowerShell 里反引号是转义符（`n），不当命令替换。不带引号的反引号会被拆到几个词里，所以连起来找。
 */
const substitutionsReadOnly = (raws, powershell) => {
  const line = raws.map((raw) => raw.replace(/'[^']*'/g, "''")).join(' ');
  if (!(powershell ? /\$\(/ : /\$\(|`/).test(line)) return true;
  return substitutions(line, !powershell).every((text) =>
    commandSteps(text).every(({ words, raws }) => readOnlyStep(words.map((w) => w.toLowerCase()), raws, powershell)));
};

/** 写进去会被执行的目标：脚本、$PROFILE、.git/hooks/ 下的 */
export const EXECUTABLE_TARGET =
  /\.(?:ps1|psm1|sh|bash|cmd|bat|js|mjs|cjs|ts|mts|py|vbs)$|^\$profile\b|(?:^|[\\/])\.git[\\/]hooks[\\/]/;
/** 只把文字写进文件的程序：写进会被执行的目标时不算只读 */
const FILE_WRITERS = new Set(['tee', 'tee-object', 'set-content', 'add-content', 'out-file']);

/**
 * PowerShell 只给普通变量赋一个写死的文字（$u = 'http://…'、双引号里没有 $ 和反引号）。$env: 的会传给后面起的程序
 * （node x.mjs 读环境变量），不算；$r = Invoke-RestMethod … 这种右边是命令的也不算。
 */
const LITERAL_ASSIGNMENT = /^\$[a-z_]\w*\s*=\s*(?:'[^']*'|"[^"$`]*")$/i;

/** 只读程序借开关跑别的程序：less、more 的 +命令（+!cmd 跑 shell）、sort --compress-program、rg --pre */
const runsOther = (name, rest) =>
  ((name === 'less' || name === 'more') && rest.some((arg) => arg.startsWith('+'))) ||
  (name === 'sort' && rest.some((arg) => arg.startsWith('--compress-program'))) ||
  (name === 'rg' && rest.some((arg) => /^--pre(?:=|$)/.test(arg)));

/** git 这一段有没有借配置、开关去跑别的程序 */
function gitRunsProgram(words) {
  return words.some((word, i) =>
    /^--(?:ext-diff|open-files-in-pager|textconv|config-env)/.test(word) ||
    (word === '-o' && words.includes('grep')) || (word === '-c' && GIT_RUNS_PROGRAM.test(words[i + 1] ?? '')));
}

/**
 * 这一段跑的是只读、只打印的程序（git grep/log/diff 这类、npm test 也算）。词里有 $( )、反引号的，
 * 里面也得是只读的；git 借 -c、--ext-diff 跑别的程序的、程序前面给 PAGER、LESSOPEN、GIT_* 这类变量赋了别的程序的，不算只读；
 * tee、Set-Content 这类写进脚本、$PROFILE、.git/hooks/ 的，不算只读。
 * words 是小写的词，raws 是原样的词（带引号），没有就用 words。
 */
export function readOnlyStep(words, raws = words, powershell = false) {
  if (!substitutionsReadOnly(raws, powershell)) return false;
  const { name, rest, sub, word } = programOf(words);
  const at = word ? words.indexOf(word) : words.length;
  if (words.slice(0, at).some(launches)) return false;
  if (FILE_WRITERS.has(name) && rest.some((arg) => EXECUTABLE_TARGET.test(arg.replace(/^-{1,2}[\w-]+[=:]/, '')))) return false;
  if (runsOther(name, rest)) return false;
  if (READ_ONLY_PROGRAMS.has(name)) return true;
  if (name === 'git') return READ_ONLY_GIT.has(sub) && !gitRunsProgram(words);
  return name === 'npm' && rest.find((arg) => !arg.startsWith('-')) === 'test';
}

/** ${PORT:-3001} 这类带默认值的写法：另出一份换成默认值的 */
const withDefaults = (text) => {
  const filled = text.replace(/\$\{\w+:?[-=]([^{}]*)\}/g, '$1');
  return filled === text ? [] : [filled];
};

/**
 * 命令行里真会去跑的那一段提到了 mentions 认的字样：返回那一段的文字（管道前头提到、后头去跑的返回前头那段），没有返回空串。
 * 同一条命令里赋的变量先展开（赋值号左边的不换），${X:-默认} 也按默认值看一遍；写进文件的 heredoc、here-string 正文不算；
 * 跑的是只读、只打印的程序的段不算；同一条管道里前头只读的段提到了、后头有一段不是只读的（echo 地址 | xargs curl），算。
 * PowerShell 里只给普通变量赋写死的文字的段（LITERAL_ASSIGNMENT），只有整条命令别的段也都只读时才不算
 * （变量还能经 $script:u、Get-Variable、$using:u 这类写法被别的段用到，展开认不全）。
 */
export function runningMention(command, mentions, cwd = '.', powershell = false) {
  if (!command || typeof command !== 'string') return '';
  const runnable = writableText(command);
  const values = variableValues(norm(runnable), cwd, norm(runnable, true));
  for (const text of [runnable, ...expandText(runnable, values, true)].flatMap((variant) => [variant, ...withDefaults(variant)])) {
    const steps = commandSteps(text).map((step) => ({
      ...step,
      assigns: powershell && LITERAL_ASSIGNMENT.test(step.raws.join(' ')),
      readOnly: readOnlyStep(step.words.map((word) => word.toLowerCase()), step.raws, powershell),
    }));
    const quiet = steps.every((step) => step.assigns || step.readOnly);
    let piped = '';
    let length = 0;
    for (const { words, before, assigns, readOnly } of steps) {
      // 管道接着的段：| 后面的，和管道里 { … } 花括号里的
      const inPipe = before === '|' || (length > 1 && /^[{}()]+$/.test(before));
      if (!inPipe) [piped, length] = ['', 0];
      length += 1;
      const line = words.join(' ');
      const mentioned = mentions(line);
      if (!readOnly && !(assigns && quiet) && (mentioned || piped)) return mentioned ? line : piped;
      if (mentioned) piped = line;
    }
  }
  return '';
}

/** 命令行要连正式实例、启停服务器上的正式服务（真会去跑的那一段提到的，见 runningMention）：要用户确认的理由 */
export const commandInstanceReason = (command, cwd = '.', powershell = false) =>
  officialInstanceReason(runningMention(command, mentionsInstance, cwd, powershell));
