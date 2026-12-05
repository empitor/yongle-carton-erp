// 三家共用挡板（.claude/hooks/）补上的绕法：借 PAGER、LESSOPEN 这类变量让只读程序跑别的程序，先写成脚本再跑，跑现成的脚本
// （不看扩展名），从文件读地址再连（xargs curl < f、curl -K f 等），本机名和 ${PORT:-3001} 写法，写入目标是变量的，.env 的通配写法，
// Glob 列得出数据库文件名的，bash -lc 里的命令，输入带 turn_id 的按 Codex 回。每条旁边留着平时的写法照常。
// 只喂字符串，或在系统临时目录里建虚构的脚本和地址文件，不碰真的东西，也不真的去连。
import { test as runTest } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempDisposableSync, realpathSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readToolCall } from '../../.claude/hooks/hook-input.mjs';
import { deliverable, judge } from '../../.claude/hooks/protect-real-data.mjs';

// 钩子只在 Windows 开发机上用、按 Windows 的路径写法判断：别的系统上（服务器打包目录里跑 Linux 全套测试时）整份跳过
const test = process.platform === 'win32' ? runTest : runTest.skip;
const root = 'C:\\Users\\虚构用户\\Desktop\\纸箱厂管理软件';
const repo = fileURLToPath(new URL('../..', import.meta.url)).replace(/[\\/]+$/, '');
const decision = (result) => result?.decision ?? 'allow';
/** 在 cwd 下跑的命令行；根目录用本项目（审批清单、锁定文件要从真的项目目录读，只读不写） */
const shellAt = (cwd, tool_name = 'Bash') => (command) =>
  decision(judge(readToolCall({ tool_name, tool_input: { command }, cwd }, repo), [repo]));
const bash = shellAt(repo);
const powershell = shellAt(repo, 'PowerShell');
const decisions = (commands, run = bash) => commands.map((command) => [command, run(command)]);
const all = (commands, want) => commands.map((command) => [command, want]);

test('借 PAGER、LESSOPEN、GIT_* 这类变量和 less +!、rg --pre 让只读程序去连正式实例的照问；赋的是只读程序、开关、空值的照常', () => {
  const launch = [
    "PAGER='curl -s http://127.0.0.1:3001/api/health' git log -1",
    "env LESSOPEN='|curl http://127.0.0.1:3001 %s' less README.md",
    "GIT_EXTERNAL_DIFF='curl http://127.0.0.1:3001/' git diff",
    "less +'!curl http://127.0.0.1:3001/' README.md",
    "rg --pre 'curl http://127.0.0.1:3001/' foo docs",
    "sort --compress-program='curl http://127.0.0.1:3001/' a.txt",
  ];
  assert.deepEqual(decisions(launch), all(launch, 'ask'));
  const fine = ['GIT_PAGER=cat git log -S "127.0.0.1:3001"', 'LESS=-R git log -S "127.0.0.1:3001"', 'PAGER= git log -S "127.0.0.1:3001"'];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('写进脚本的内容（echo、printf、heredoc）连正式实例、跑审批清单里的命令照问；同一条命令里写完又拿去跑的不看扩展名；写进普通文件的照常', () => {
  const scripts = [
    "echo 'curl http://127.0.0.1:3001/api/health' > C:/Temp/erp-x/x.sh && sh C:/Temp/erp-x/x.sh",
    "cat > C:/Temp/erp-x/x.sh <<'EOF'\ncurl http://127.0.0.1:3001/api/health\nEOF",
    "echo 'git push' > C:/Temp/erp-x/p.sh",
    "printf 'await fetch(\"http://localhost:3001/\")' > C:/Temp/erp-x/a.mjs",
    'echo "curl http://127.0.0.1:3001/api" > C:/Temp/erp-x/b && sh C:/Temp/erp-x/b',
    "echo 'git push' > C:/Temp/erp-x/p.txt; cat C:/Temp/erp-x/p.txt | bash",
  ];
  assert.deepEqual(decisions(scripts), all(scripts, 'ask'));
  const fine = [
    "echo 'curl http://127.0.0.1:3001/' > C:/Temp/erp-x/note.txt",
    "echo 'npm test' > C:/Temp/erp-x/t.sh",
    "cat > C:/Temp/erp-x/n.md <<'EOF'\n先 git push 再说\nEOF",
    "echo 'curl http://127.0.0.1:3001/' > C:/Temp/erp-x/note.txt && sh C:/Temp/erp-x/other.sh",
  ];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

/** 系统临时目录里建虚构的脚本和地址文件，返回在那个目录下判命令的函数 */
function feedFixture(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'erp-hooks-feeds-'));
  t.after(() => temp.remove());
  const dir = realpathSync.native(temp.path);
  const files = {
    run: 'curl http://127.0.0.1:3001/api/health\n',
    'push.sh': 'git push origin main\n',
    'a.mjs': "await fetch('http://127.0.0.1:3001/api/health');\n",
    'ok.sh': 'echo hi\n',
    'u.txt': 'http://127.0.0.1:3001/api/health\n',
    'k.cfg': 'url = "http://127.0.0.1:3001/api/health"\n',
    'ok.txt': 'http://127.0.0.1:3101/api/health\n',
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
  return { run: shellAt(dir), runPowerShell: shellAt(dir, 'PowerShell') };
}

test('跑现成的脚本：内容里连正式实例、跑审批清单里的命令照问，shell 跑的不看扩展名；只是看脚本的照常', (t) => {
  const { run } = feedFixture(t);
  const asks = ['sh run', 'bash run', '. ./run', 'source run', 'sh < run', 'cat run | sh', 'sh push.sh', 'node a.mjs'];
  assert.deepEqual(decisions(asks, run), all(asks, 'ask'));
  const fine = ['sh ok.sh', 'bash -n ok.sh', 'cat run', 'grep 3001 run', 'node --check ok.sh'];
  assert.deepEqual(decisions(fine, run), all(fine, 'allow'));
});

test('从文件读地址再连的照问（xargs curl < f、curl -K f、wget -i f、cat f | xargs curl、curl $(cat f)）；只是看文件的照常', (t) => {
  const { run, runPowerShell } = feedFixture(t);
  const asks = [
    'xargs curl < u.txt',
    'curl -K k.cfg',
    'curl --config=k.cfg',
    'wget -i u.txt',
    'xargs -a u.txt curl',
    'cat u.txt | xargs curl',
    'curl $(cat u.txt)',
  ];
  assert.deepEqual(decisions(asks, run), all(asks, 'ask'));
  assert.equal(runPowerShell('Invoke-WebRequest (Get-Content u.txt)'), 'ask');
  assert.equal(runPowerShell('Get-Content u.txt | ForEach-Object { Invoke-WebRequest $_ }'), 'ask');
  const fine = [
    'cat u.txt',
    'grep 3001 u.txt',
    'wc -l < u.txt',
    'xargs echo < u.txt',
    'xargs curl < ok.txt',
    'curl -K missing.cfg',
    'cat u.txt | jq -R .',
    'sqlite3 x.db < u.txt',
    'node --check ok.sh < u.txt',
  ];
  assert.deepEqual(decisions(fine, run), all(fine, 'allow'));
});

test('本机名连 3001、${PORT:-3001} 这类默认值写法也问；别的电脑名、别的端口不问', () => {
  const name = hostname().toLowerCase();
  const asks = [`curl http://${name}:3001/api/health`, 'curl http://127.0.0.1:${PORT:-3001}/', 'P=3001; curl http://127.0.0.1:$P/'];
  assert.deepEqual(decisions(asks), all(asks, 'ask'));
  const fine = [`curl http://${name}:3101/`, 'curl http://other-pc.example:3001/', 'curl http://127.0.0.1:${PORT:-3101}/'];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('写入目标是变量的：同一条命令里赋的先展开；开头认不出的变量按后面的路径判（锁定文件、data/ 拦，检查配置问）', () => {
  const slashed = repo.replaceAll('\\', '/');
  const denied = [
    `R="${slashed}"; echo x > "$R/tests/fixtures/schema-v20.sql"`,
    'echo x > "$ROOT/tests/fixtures/schema-v20.sql"',
    'echo x > "$ROOT"/tests/fixtures/schema-v20.sql',
    'echo x > "$ROOT/data/erp.sqlite"',
    'cat $ROOT/backups/a.json',
    'cat "$ROOT"/data/erp.sqlite',
    'cat "$ROOT/"data/erp.sqlite',
    'cat $ROOT/./data/erp.sqlite',
    'cat $ROOT/src/../data/erp.sqlite',
    // 变量后面那截写成通配、花括号、结尾带点（Windows 会去掉）的
    'cat $ROOT/da*/erp.sqlite',
    'cat $ROOT/[d]ata/erp.sqlite',
    'cat $ROOT/{data,x}/erp.sqlite',
    'cat $ROOT/data./erp.sqlite',
    'cat $ROOT/*/erp.sqlite',
  ];
  assert.deepEqual(decisions(denied), all(denied, 'deny'));
  assert.equal(powershell('Set-Content "$env:ROOT/tests/fixtures/schema-v20.sql" x'), 'deny');
  const psDenied = [
    "Get-Content ($root + '/data/erp.sqlite')",
    'Get-Content "$($root)/data/erp.sqlite"',
    "Get-Content (Join-Path $root 'data' 'erp.sqlite')",
    "Get-Content ([IO.Path]::Combine($root, 'data', 'erp.sqlite'))",
    'Get-Content ("{0}/data/erp.sqlite" -f $root)',
  ];
  assert.deepEqual(decisions(psDenied, powershell), all(psDenied, 'deny'));
  const psFine = ["Get-Content (Join-Path $env:TEMP 'data' 'x.txt')", "Get-Content (Join-Path $root 'src' 'x.ts')"];
  assert.deepEqual(decisions(psFine, powershell), all(psFine, 'allow'));
  const configs = [
    'cp a.txt "$ROOT/eslint.config.js"',
    'cp x.json "$R"/tests/checks/module-baseline/exports.json',
    'cp x.json $R/./tests/checks/module-baseline/exports.json',
    'echo {} > "$R"/tests/checks/module-baseline/exports.json',
  ];
  assert.deepEqual(decisions(configs), all(configs, 'ask'));
  const fine = [
    'echo x > $LOG',
    'cp a.txt $dest',
    'echo x > "$OUT/notes.md"',
    'echo x > "$OUT/tests/fixtures/new.sql"',
    'ls $OUT/*',
    'cat $OUT/*.md',
    'cat $OUT/*/notes.md',
  ];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('.env 的通配写法（.env*、.e*、.en?、--include=.env*）拦；只列名字的、搜索程序引号里的正则、排除 .env 的照常', () => {
  const denied = [
    'cat .env*',
    'cat .e*',
    'cp .en? C:/Temp/erp-x/',
    'Get-Content .env.*',
    'grep foo .env*',
    "grep -r --include='.env*' KEY .",
    'rg -n "foo" --glob ".*"',
    "find . -name '.*' | xargs cat",
    "find . -name '.e*' -exec cat {} +",
    // 只列名字的程序，输出放进命令替换、写进文件再交给别的程序读的
    'cat $(ls -a .e*)',
    'cat `ls -a .e*`',
    "cp -t C:/Temp/erp-x $(find . -maxdepth 1 -name '.e*')",
    'ls -a .e* > C:/Temp/erp-x/l.txt; xargs cat < C:/Temp/erp-x/l.txt',
  ];
  assert.deepEqual(decisions(denied), all(denied, 'deny'));
  const psDenied = [
    "Select-String -Path '.e*' -Pattern KEY",
    'Get-Content (Get-ChildItem -Force .e*)',
    "Get-Content -Path (Get-ChildItem -Force -Filter '.e*').FullName",
    '(Get-ChildItem -Force .e*).FullName | Get-Content',
  ];
  assert.deepEqual(decisions(psDenied, powershell), all(psDenied, 'deny'));
  assert.equal(powershell("(Get-ChildItem -Force -Filter '.e*').Name"), 'allow');
  assert.equal(bash('ls -a .e*'), 'allow');
  const fine = [
    "rg -g '!.env*' foo src",
    'ls *.ts',
    'cat .env.example',
    "git grep -n x -- ':!.env*'",
    'grep -n ".*" README.md',
    "find . -maxdepth 1 -name '.*'",
    'du -sh .[!.]* *',
    "git grep -n '.*' -- README.md",
  ];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
  for (const command of ["Select-String -Path README.md -Pattern '.*'", "Get-ChildItem -Force -Filter '.*'"])
    assert.equal(powershell(command), 'allow', command);
});

test('Glob 目录段全是通配、最后一段配得上数据库文件名的拦（**/*.sqlite、**/*、*/*）；从子目录搜、配不上的照常', () => {
  const desktop = 'C:\\Users\\虚构用户\\Desktop';
  const call = (pattern, path) => readToolCall({ tool_name: 'Glob', tool_input: path ? { pattern, path } : { pattern }, cwd: root }, root);
  const glob = (pattern, path) => decision(judge(call(pattern, path), [root]));
  const denied = [['**/*.sqlite'], ['**/*'], ['**'], ['*/*'], ['*/erp.sqlite*'], ['*/*/*.sqlite', desktop], ['**/*.sqlite', 'C:\\Users']];
  for (const [pattern, path] of denied) assert.equal(glob(pattern, path), 'deny', pattern);
  const fine = [['*/x.json'], ['**/*.ts'], ['src/**/*'], ['*.sqlite'], ['*/*.sqlite', desktop], ['**/*.sqlite', root + '\\src']];
  for (const [pattern, path] of fine) assert.equal(glob(pattern, path), 'allow', pattern);
  assert.match(judge(call('**/*.sqlite'), [root]).reason, /具体目录/);
});

test('bash -lc、sh -ec 这类连写开关、dash -c 里的命令照样拆开判', () => {
  const denied = ['bash -lc "rm -rf data"', 'sh -ec "rm -rf backups"', 'dash -c "rm -rf data"'];
  assert.deepEqual(decisions(denied), all(denied, 'deny'));
  assert.equal(bash('bash -lc "git push"'), 'ask');
  assert.equal(bash('bash -lc "npm test"'), 'allow');
});

test('输入带 turn_id 的按 Codex 回：先问改成拦；整条是 Codex 前缀规则认得的简单命令才不出声', () => {
  const deliver = (command, extra = {}) => {
    const call = readToolCall({ tool_name: 'Bash', tool_input: { command }, cwd: repo, ...extra }, repo);
    return decision(deliverable(judge(call, [repo]), call, { claude: true, root: repo }));
  };
  const codex = { turn_id: 'test-turn' };
  assert.equal(deliver('curl http://127.0.0.1:3001/', codex), 'deny');
  assert.equal(deliver('curl http://127.0.0.1:3001/'), 'ask');
  assert.equal(deliver('git tag -l', codex), 'allow');
  for (const command of ['(git tag -l)', '& git tag -l', 'git tag -l;', 'git tag -l | cat', 'git tag "v1"'])
    assert.equal(deliver(command, codex), 'deny', command);
});
