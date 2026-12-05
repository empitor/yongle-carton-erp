// 一条命令会把哪些文件的内容读进来用（script-scan.mjs 调用）：跑的脚本文件（含这条命令刚写进去又直接跑的 > b && ./b）；
// 用 <、管道、$(cat …)、括号交给 sh、node、iex、cmd /c 这类解释器的文件，xargs -a f sh -c 读的文件（当脚本）；交给别的程序当参数、地址用的文件（xargs curl < f、curl -K f、wget -i f、xargs -a f、
// cat f | xargs curl、curl $(cat f)，当数据；从标准输入进来的只算 xargs、ForEach-Object 和会连网的程序接的，cat f | jq 不算）。
// 这里只认出是哪些文件、怎么用，读和扫内容在 script-scan.mjs。
import { norm } from './paths.mjs';
import { readOnlyStep } from './instance.mjs';
import { commandName, commandSteps, commandWrites, programOf, substitutions, writableText } from './shell-words.mjs';

const POWERSHELL_SCRIPT = /\.psm?1$/i;
const SHELL_SCRIPT = /\.(?:sh|bash|cmd|bat)$/i;
const CODE_SCRIPT = /\.(?:[cm]?[jt]s|py)$/i;
/** 跑后面那个文件的 shell：第一个不是开关的词就是脚本，不看扩展名 */
const SHELL_RUNNERS = new Set(['sh', 'bash', 'zsh', 'dash', 'source']);
const POWERSHELL_RUNNERS = new Set(['powershell', 'pwsh']);
const CODE_RUNNERS = new Set(['node', 'tsx', 'ts-node', 'deno', 'bun', 'python', 'python3', 'py']);
/** 运行器带值的开关：后面那个词不是要跑的脚本 */
const RUNNER_VALUE =
  /^(?:--import|-r|--require|--loader|--experimental-loader|-c|--conditions|--env-file|--input-type|--test-reporter|--test-reporter-destination|-command|-encodedcommand)$/i;
/** 读文件、把内容往下交的程序 */
const READERS = new Set(['cat', 'type', 'get-content', 'gc', 'head', 'tail', 'more', 'sort', 'uniq']);
/** 程序从文件里读参数、地址的开关（区分大小写：curl 的 -k 是另一个开关）：[程序, 开关, 等号写法] */
const LIST_OPTIONS = [
  ['curl', /^(?:-K|--config)$/, /^--config=(.+)$/],
  ['wget', /^(?:-i|--input-file)$/, /^--input-file=(.+)$/],
  ['aria2c', /^(?:-i|--input-file)$/, /^--input-file=(.+)$/],
  ['xargs', /^(?:-a|--arg-file)$/, /^--arg-file=(.+)$/],
];

const scriptKind = (word) =>
  POWERSHELL_SCRIPT.test(word) ? 'powershell' : SHELL_SCRIPT.test(word) ? 'shell' : CODE_SCRIPT.test(word) ? 'code' : '';

/** 比对用的文件写法：统一斜杠、小写，去掉开头的 ./ */
const fileKey = (word) => norm(word).replace(/^(?:\.\/)+/, '');

/**
 * 这一段跑的脚本文件：程序本身是脚本（./x.sh、& .\x.ps1）、. x、运行器后面的脚本（shell 跑的不看扩展名），
 * 程序本身是这条命令刚写进去的文件（> b && ./b，不看扩展名，当 shell 脚本；当前目录的文件要带路径才跑得起来，
 * 不带斜杠的 Set-Content 这类程序名不算）。written 是 fileKey 过的写入目标。
 */
function runScripts(words, written = new Set()) {
  const program = programOf(words);
  const at = program.word ? words.indexOf(program.word) : words.length;
  const out = [];
  const justWritten = program.word.includes('/') && written.has(fileKey(program.word));
  if (scriptKind(program.word)) out.push({ word: program.word, kind: scriptKind(program.word) });
  else if ((words[0] === '.' && program.word) || justWritten) out.push({ word: program.word, kind: 'shell' });
  const runner = SHELL_RUNNERS.has(program.name) ? 'shell'
    : POWERSHELL_RUNNERS.has(program.name) ? 'powershell' : CODE_RUNNERS.has(program.name) ? 'code' : '';
  const rest = runner ? words.slice(at + 1) : [];
  for (let i = 0; i < rest.length; i++) {
    if (RUNNER_VALUE.test(rest[i])) i += 1;
    else if (scriptKind(rest[i])) out.push({ word: rest[i], kind: scriptKind(rest[i]) });
    else if (runner === 'shell' && !rest[i].startsWith('-')) {
      out.push({ word: rest[i], kind: 'shell' });
      break;
    }
  }
  return out;
}

/** 从标准输入接内容当参数、地址用的：xargs、ForEach-Object 这类逐行跑命令的，和本身会连网的程序 */
const STDIN_USERS = new Set([
  'xargs', 'parallel', 'foreach-object', '%', 'curl', 'wget', 'aria2c', 'invoke-webrequest', 'iwr', 'invoke-restmethod', 'irm',
  'start-process', 'ssh', 'nc', 'ncat', 'telnet',
]);

/**
 * 读进来的内容在这一段怎么用：shell、powershell 当命令跑，code 当代码跑，data 当参数、地址用；只读的程序只是打印，返回空串。
 * stdin 为真是从标准输入进来的（< 文件、管道）：这一段在跑脚本文件的（node x.mjs < f）是给脚本的数据，不算；
 * 别的程序只有 STDIN_USERS 里的算当参数、地址用（jq、markdownlint 这类只是读）。
 */
function consumerKind(step, powershell, stdin = false) {
  if (stdin && runScripts(step.words).length) return '';
  const lower = step.words.map((word) => word.toLowerCase());
  const { name } = programOf(lower);
  // cmd /c (gc f)：/c 后面的命令在括号里，认不出程序时看第一个词
  const runner = name || commandName(lower[0] ?? '');
  if (POWERSHELL_RUNNERS.has(runner) || runner === 'iex' || runner === 'invoke-expression') return 'powershell';
  if (SHELL_RUNNERS.has(runner) || runner === 'cmd') return 'shell';
  if (CODE_RUNNERS.has(runner)) return 'code';
  if (readOnlyStep(lower, step.raws, powershell)) return '';
  return !stdin || STDIN_USERS.has(name) || STDIN_USERS.has(commandName(lower[0] ?? '')) ? 'data' : '';
}

/** 这一段用开关指的、从里面读参数和地址的文件：curl -K、wget -i、xargs -a 这类 */
function listFiles(step) {
  const names = new Set(step.words.map(commandName));
  const out = [];
  for (const [program, flag, joined] of LIST_OPTIONS) {
    if (!names.has(program)) continue;
    step.words.forEach((word, i) => {
      if (flag.test(word) && step.words[i + 1]) out.push(step.words[i + 1]);
      const value = joined.exec(word)?.[1];
      if (value) out.push(value);
    });
  }
  return out;
}

/**
 * xargs 把读进来的每一行交给 shell、解释器跑的（xargs -a f -I{} sh -c {}）：那个运行器的类别，不是返回空串。
 * 看 xargs 后面的词，和紧跟着被 {} 拆开的段。
 */
function xargsKind(steps, i) {
  const words = [...steps[i].words];
  for (const step of steps.slice(i + 1)) {
    if (!/^[{}\s]+$/.test(step.before)) break;
    words.push(...step.words);
  }
  const names = words.map((word) => commandName(word.toLowerCase()));
  const at = names.indexOf('xargs');
  if (at < 0) return '';
  for (const name of names.slice(at + 1)) {
    if (POWERSHELL_RUNNERS.has(name)) return 'powershell';
    if (SHELL_RUNNERS.has(name) || name === 'cmd') return 'shell';
    if (CODE_RUNNERS.has(name)) return 'code';
  }
  return '';
}

/** 读文件、往下交内容的段（cat f、Get-Content f、$(< f)）里的文件：不是开关的词，和 < 读的 */
function readerFiles(step) {
  const { name, rest } = programOf(step.words);
  return [...(READERS.has(name) ? rest.filter((word) => !word.startsWith('-')) : []), ...step.inputs];
}

/**
 * 一条命令会读进内容去用的文件：[{ word（原样写法，可能带变量）, kind }]。kind：shell、powershell（当命令跑）、
 * code（当代码跑）、data（当参数、地址用）。写进文件的 heredoc、here-string 正文不算。
 */
export function fileFeeds(command, powershell = false) {
  if (!command || typeof command !== 'string') return [];
  const steps = commandSteps(norm(writableText(command), true));
  const written = new Set(commandWrites(command).map(fileKey));
  const out = [];
  // runner：这一段是 xargs 交给 shell、解释器跑的（见 xargsKind），读进来的内容按那个运行器算
  const feed = (words, step, stdin = false, runner = '') => {
    const kind = words.length ? runner || consumerKind(step, powershell, stdin) : '';
    if (kind) out.push(...words.map((word) => ({ word, kind })));
  };
  let piped = [];
  steps.forEach((step, i) => {
    const runner = xargsKind(steps, i);
    out.push(...runScripts(step.words, written));
    feed(listFiles(step), step, false, runner);
    feed(step.inputs, step, true, runner);
    const line = step.raws.map((raw) => raw.replace(/'[^']*'/g, "''")).join(' ');
    for (const inner of substitutions(line, !powershell)) for (const sub of commandSteps(inner)) feed(readerFiles(sub), step);
    // 管道前头读文件的段交给后头每一段；PowerShell 括号里读文件的（iwr (Get-Content f)）交给括号前那段
    if (step.before === '|') feed(piped, step, true, runner);
    else piped = [];
    if (/\($/.test(step.before) && i > 0) feed(readerFiles(step), steps[i - 1]);
    piped.push(...readerFiles(step));
  });
  return out;
}
