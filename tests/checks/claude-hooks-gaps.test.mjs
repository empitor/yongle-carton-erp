// 三家共用挡板（.claude/hooks/）补上的漏拦和改掉的多拦：管道删除、$PWD/~ 这类变量、多层 $( )、npx -p、\\?\ 前缀、Glob 列
// data 里的文件名、正式实例地址的别的写法、带选项的 systemctl、Antigravity 的 TargetFile/SearchDirectory（拦或先问）；
// 子目录下 git clean -x、tar -C、node -e 只读锁定文件、先 cd 再列目录、-Filter data、Join-Path 拼在临时目录下、
// 浏览器里找字、PowerShell 只给变量赋地址、只是提到 npm run build（放行），cd 进子目录后写的 data/…（照拦），
// 每条多拦改掉的旁边都留着该拦的写法照拦。只喂字符串或在系统临时目录里建虚构目录，不碰真的东西。
import { test as runTest } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempDisposableSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readToolCall } from '../../.claude/hooks/hook-input.mjs';
import { judge } from '../../.claude/hooks/protect-real-data.mjs';

// 钩子只在 Windows 开发机上用、按 Windows 的路径写法判断：别的系统上（服务器打包目录里跑 Linux 全套测试时）整份跳过
const test = process.platform === 'win32' ? runTest : runTest.skip;
const root = 'C:\\Users\\虚构用户\\Desktop\\纸箱厂管理软件';
const repo = fileURLToPath(new URL('../..', import.meta.url));
const decision = (result) => result?.decision ?? 'allow';
const verdict = (input, base = root) => decision(judge(readToolCall(input, base), [base]));
/** 在 cwd 下跑的命令行（根目录是 base） */
const shellAt = (cwd, base = root) => (command) => verdict({ tool_name: 'Bash', tool_input: { command }, cwd }, base);
const bash = shellAt(root);
const tool = (tool_name, tool_input, cwd = root) => verdict({ tool_name, tool_input, cwd });
const agy = (name, args) => verdict({ toolCall: { name, args }, cwd: repo }, repo);
const decisions = (commands, run = bash) => commands.map((command) => [command, run(command)]);
const all = (commands, want) => commands.map((command) => [command, want]);

test('管道里先列文件再删的，列的起点盖住 data、backups 就拦', () => {
  const sweeps = [
    'Get-ChildItem | Remove-Item -Recurse -Force',
    'Get-ChildItem -Recurse -Filter *.tmp | Remove-Item',
    'gci -Recurse | ForEach-Object { Remove-Item $_ }',
    'ls | xargs rm -rf',
    'find . -name "*.log" | xargs -n 1 rm',
  ];
  assert.deepEqual(decisions(sweeps), all(sweeps, 'deny'));
  const fine = ['Get-ChildItem src | Remove-Item', 'Get-ChildItem C:\\Temp\\erp-x | Remove-Item -Recurse', 'ls | grep x'];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('$PWD、$(pwd)、~、$HOME、$env:USERPROFILE 拼的路径按真实路径判', () => {
  const sweeps = ['rm -rf $PWD', 'rm -rf $(pwd)', 'rm -rf $PWD/data', 'Remove-Item -Recurse ${PWD}'];
  assert.deepEqual(decisions(sweeps), all(sweeps, 'deny'));
  const home = join(homedir(), 'Desktop', '虚构项目根');
  const homes = ['rm -rf ~', 'rm -rf $HOME/Desktop', 'Remove-Item -Recurse $env:USERPROFILE'];
  assert.deepEqual(decisions(homes, shellAt(home, home)), all(homes, 'deny'));
  assert.equal(shellAt(home, home)('rm -rf ~/erp-x-tmp'), 'allow');
});

test('三层以上的 $( )、npx -p 包名、npx -c 里的命令照拦', () => {
  const runs = [
    'cat > /tmp/erp-x/a.txt <<EOF\n$(echo $(echo $(rm tests/fixtures/schema-v20.sql)))\nEOF',
    'npx -p rimraf rimraf data',
    'npx -c "rimraf backups"',
  ];
  assert.deepEqual(decisions(runs), all(runs, 'deny'));
});

test('\\\\?\\ 前缀的路径和普通写法一样拦', () => {
  assert.equal(tool('Read', { file_path: '\\\\?\\' + root + '\\data\\erp.sqlite' }), 'deny');
  assert.equal(bash('cat "\\\\?\\' + root + '\\backups\\a.json"'), 'deny');
  assert.equal(tool('Read', { file_path: '\\\\?\\' + root + '\\src\\a.ts' }), 'allow');
});

test('Glob 的通配写法列得出 data、backups 里的文件名就拦，别处和只写 * 的照常', () => {
  const glob = (pattern, path) => tool('Glob', path ? { pattern, path } : { pattern });
  for (const [pattern, path] of [['**/data/*.sqlite'], ['**/backups/**', root], ['d*/*.json'], ['**/data/*', 'C:\\Users\\虚构用户']])
    assert.equal(glob(pattern, path), 'deny', pattern);
  for (const [pattern, path] of [['**/*.ts'], ['src/**/data/*.ts'], ['*/package.json'], ['**/data/*', root + '\\src']])
    assert.equal(glob(pattern, path), 'allow', pattern);
});

test('正式实例地址的别的写法、带选项的 systemctl、service 写法都先问，看状态和别的端口不问', () => {
  const asks = [
    'curl http://127.1:3001/',
    'curl http://0:3001/',
    'curl http://127.0.0.2:3001/',
    'curl "http://[::ffff:127.0.0.1]:3001/"',
    'curl "http://[0:0:0:0:0:0:0:1]:3001/"',
    'ssh h "sudo systemctl --no-block restart yongle-carton-erp"',
    'ssh h "sudo service yongle-carton-erp restart"',
    'ssh h "sudo systemctl mask yongle-carton-erp"',
    'ssh h "sudo systemctl restart nginx yongle-carton-erp"',
  ];
  assert.deepEqual(decisions(asks), all(asks, 'ask'));
  const fine = [
    'curl http://127.0.0.1:3201/',
    'echo 10:3001',
    'ssh h "systemctl --no-pager status yongle-carton-erp"',
    'ssh h "journalctl -u yongle-carton-erp -n 50"',
    'ssh h "sudo systemctl restart nginx"',
  ];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('Antigravity 的 TargetFile、SearchDirectory 也查路径', () => {
  assert.equal(agy('write_to_file', { TargetFile: join(repo, 'tests', 'fixtures', 'schema-v20.sql') }), 'deny');
  assert.equal(agy('find_by_name', { SearchDirectory: join(repo, 'data') }), 'deny');
  assert.equal(agy('write_to_file', { TargetFile: join(repo, 'src', 'a.ts') }), 'allow');
});

test('多拦改掉：子目录下 git clean -x、tar -C 根目录下的子目录、-Filter data、浏览器里找字', () => {
  const src = shellAt(root + '\\src');
  assert.equal(src('git clean -fdx'), 'allow');
  assert.equal(src('git clean -fdx ..'), 'deny');
  assert.equal(bash('tar czf /tmp/x.tgz -C ' + root + ' src'), 'allow');
  for (const command of ['tar czf /tmp/x.tgz -C ' + root + ' .', 'tar -c -f /tmp/x.tgz .', 'tar czf /tmp/x.tgz --directory=. .'])
    assert.equal(bash(command), 'deny', command);
  assert.equal(bash('Get-ChildItem -Recurse -Filter data src'), 'allow');
  assert.equal(bash('Get-ChildItem -Path data -Filter *.json'), 'deny');
  const find = { actions: [{ name: 'find', input: { query: 'localhost:3001' } }] };
  assert.equal(tool('mcp__Claude_Browser__browser_batch', find), 'allow');
  const go = { actions: [{ name: 'navigate', input: { url: 'http://localhost:3001/' } }] };
  assert.equal(tool('mcp__Claude_Browser__browser_batch', go), 'ask');
});

test('多拦改掉：node -e 只读锁定文件、写到别处的放行；写它的、经变量写的照拦', () => {
  const v20 = 'tests/fixtures/schema-v20.sql';
  assert.equal(bash(`node -e "fs.writeFileSync('/tmp/a.sql', fs.readFileSync('${v20}'))"`), 'allow');
  const writes = [
    `node -e "fs.writeFileSync('${v20}', fs.readFileSync('${v20}') + 'x')"`,
    `node -e "const p = '${v20}'; fs.writeFileSync(p, '')"`,
    `node -e "fs.writeFileSync(process.argv[1], fs.readFileSync('${v20}'))" ${v20}`,
  ];
  assert.deepEqual(decisions(writes), all(writes, 'deny'));
});

test('多拦改掉：同一条命令里 cd 进子目录后裸写的 data 按子目录算；cd 失败也会跑到的照拦', () => {
  assert.equal(bash('cd src && ls data'), 'allow');
  assert.equal(bash('cd src && rm -rf data'), 'allow');
  const still = ['cd src && cd .. && rm -rf data', 'cd src || rm -rf data', 'cd 没有的目录; rm -rf data', 'cd src | ls data', 'cd src && cat data/x'];
  assert.deepEqual(decisions(still), all(still, 'deny'));
});

test('cd 进子目录后写的 data/… 照拦：程序自己换目录（git -C、env -C、-WorkingDirectory）、子壳里再 cd 的认不全', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'erp-hooks-cd-'));
  t.after(() => temp.remove());
  const main = realpathSync.native(temp.path);
  const worktree = join(main, '.claude', 'worktrees', 'w');
  mkdirSync(join(main, 'src'));
  mkdirSync(worktree, { recursive: true });
  const run = shellAt(main, main);
  const ps = (command) => verdict({ tool_name: 'PowerShell', tool_input: { command }, cwd: main }, main);
  const bypasses = [
    'cd src && git -C .. add -f data/erp.sqlite',
    'cd src && env -C .. cat data/erp.sqlite',
    'cd src && env --chdir=.. base64 data/erp.sqlite',
    'cd src && (cd .. && cat data/erp.sqlite)',
    'cd src && { cd ..; cat data/erp.sqlite; }',
    'cd src && cat data/x.ts',
  ];
  assert.deepEqual(decisions(bypasses, run), all(bypasses, 'deny'));
  const psBypasses = ["cd src; Start-Process cmd -WorkingDirectory .. -ArgumentList '/c type data\\erp.sqlite'", 'cd src; & { cd ..; gc data/erp.sqlite }'];
  assert.deepEqual(decisions(psBypasses, ps), all(psBypasses, 'deny'));
  // 工作区里：原目录的上级在主项目里，子壳里 cd .. 读到的是主项目的 data
  const inWorktree = (command) => decision(judge(readToolCall({ tool_name: 'Bash', tool_input: { command }, cwd: worktree }, worktree), [worktree, main]));
  assert.equal(inWorktree('cd ../../../src && (cd .. && cat data/erp.sqlite)'), 'deny');
  assert.equal(run('cd src && cat $(git rev-parse --show-toplevel)/data/erp.sqlite'), 'deny');
});

test('多拦改掉：PowerShell 只给变量赋写死的地址、别的段也都只读的不问；有一段不是只读的（不论怎么引用变量）照问', () => {
  const ps = (command) => tool('PowerShell', { command });
  const fine = [
    "$base = 'http://127.0.0.1:3001'; Write-Output $base",
    '$note = "记一下 127.0.0.1:3001"',
    "$base='http://127.0.0.1:3001'",
    "$u = 'http://127.0.0.1:3001'; Write-Output $script:u",
  ];
  assert.deepEqual(decisions(fine, ps), all(fine, 'allow'));
  const asks = [
    "$base = 'http://127.0.0.1:3001'; Invoke-RestMethod \"$base/api/health\"",
    "$u = 'http://127.0.0.1:3001'; Start-Process $u",
    "$c = 'curl http://127.0.0.1:3001'; iex $c",
    "$env:ERP_BASE = 'http://127.0.0.1:3001'; node x.mjs",
    "$r = Invoke-RestMethod 'http://127.0.0.1:3001/'",
    '$u = "http://127.0.0.1:3001/$p"',
    "$u = 'http://127.0.0.1:3001'; Invoke-RestMethod $script:u",
    "$u = 'http://127.0.0.1:3001'; Invoke-RestMethod ${global:u}",
    "$u = 'http://127.0.0.1:3001'; Invoke-RestMethod (Get-Variable u -ValueOnly)",
    "$u = 'http://127.0.0.1:3001'; Invoke-RestMethod (gv u).Value",
    "$u = 'http://127.0.0.1:3001'; Start-Job { Invoke-RestMethod $using:u } | Receive-Job -Wait",
  ];
  assert.deepEqual(decisions(asks, ps), all(asks, 'ask'));
  // Codex 把 PowerShell 也按 Bash 报：bash 里 $u = '…' 会把 $u 的值当命令跑，不放宽
  assert.equal(bash("$base = 'http://127.0.0.1:3001'"), 'ask');
});

test('多拦改掉：构建（npm run build 这类）只在真要跑时拦；grep、echo、git log 里提到的放行，交给 sh、bash -c 跑的照拦', () => {
  const fine = [
    'grep -rn "npm run build" docs',
    'echo "npm run build"',
    'git log -S "npm run build"',
    'cat scripts/build.mjs',
    "cat > C:/Temp/erp-x/n.md <<'EOF'\n先 npm run build\nEOF",
    'npx vite build --outDir C:/Temp/erp-x --emptyOutDir',
    'echo "npm run build" > C:/Temp/erp-x/n.txt && sh C:/Temp/erp-x/other.sh',
    'echo "npm run build" > C:/Temp/erp-x/n.txt && ./other',
    "cat >> C:/Temp/erp-x/n.md <<'EOF'\n- `echo \"npm run build\" > b && sh b`\nEOF\necho done",
  ];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
  const builds = [
    'npm run build',
    'echo "npm run build" | sh',
    'bash -c "npm run build"',
    'npx vite build',
    'node scripts/build.mjs',
    'T=build; npm run $T',
    'npm run build | tee C:/Temp/erp-x/build.log',
    'echo "npm run build" > C:/Temp/erp-x/b.sh && sh C:/Temp/erp-x/b.sh',
    "cat > C:/Temp/erp-x/b.sh <<'EOF'\nnpm run build\nEOF\nsh C:/Temp/erp-x/b.sh",
    "less -f +'!npm run build' README.md",
    // 写完又拿去跑的，不看扩展名
    'echo "npm run build" > C:/Temp/erp-x/b && sh C:/Temp/erp-x/b',
    'echo "npm run build" > C:/Temp/erp-x/b.txt && bash C:/Temp/erp-x/b.txt',
    'echo "npm run build" > C:/Temp/erp-x/b.txt; cat C:/Temp/erp-x/b.txt | sh',
    // 写完直接当程序跑的、xargs -a 读出来交给 sh -c 的
    'echo "npm run build" > b && ./b',
    'echo "npm run build" > C:/Temp/erp-x/b; chmod +x C:/Temp/erp-x/b; C:/Temp/erp-x/b',
    "printf '%s' \"npm run build\" > C:/Temp/erp-x/b; xargs -a C:/Temp/erp-x/b -I{} sh -c {}",
  ];
  assert.deepEqual(decisions(builds), all(builds, 'deny'));
  const psBuilds = [
    "Write-Output 'npm run build' | Out-File b.ps1; ./b.ps1",
    "Set-Content C:/Temp/erp-x/b.txt 'npm run build'; cmd /c (gc C:/Temp/erp-x/b.txt)",
  ];
  for (const command of psBuilds) assert.equal(tool('PowerShell', { command }), 'deny', command);
});

test('多拦改掉：cd 到真存在的子目录后用 ; 接着的也按子目录算', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'erp-hooks-cd-'));
  t.after(() => temp.remove());
  const base = realpathSync.native(temp.path);
  mkdirSync(join(base, 'src'));
  assert.equal(shellAt(base, base)('cd src; ls data'), 'allow');
  assert.equal(shellAt(base, base)('cd 没有的目录; ls data'), 'deny');
  assert.equal(shellAt(base, base)('pushd src; popd; rm -rf data'), 'deny');
});

test('cd 回到原处（cd -、popd、Pop-Location）或目标是没展开的变量时，后面的按原目录算', () => {
  const back = [
    'cd - && rm -rf data',
    'cd src && cd - && rm -rf data',
    'pushd src && popd && rm -rf data',
    'Push-Location src && Pop-Location && Remove-Item -Recurse data',
    'cd $OLDPWD && rm -rf data',
    'cd "$CLAUDE_PROJECT_DIR" && rm -rf data',
    'cd $P && rm -rf data',
    'cd %CD% && rd /s /q data',
    'Set-Location -Path $root && rm -rf data',
  ];
  assert.deepEqual(decisions(back), all(back, 'deny'));
  const fine = ['cd src && ls data', 'pushd src && rm -rf data', 'cd ~/erp-x && rm -rf data', 'cd $PWD/src && ls data'];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});

test('多拦改掉：Join-Path 拼在临时目录下的 data\\… 放行；父目录认不出的、在项目里的照拦', () => {
  const temps = [
    '$t = Join-Path $env:TEMP "erp-x"; $env:DB_PATH = Join-Path $t "data\\erp.sqlite"',
    'Join-Path $env:TEMP "data\\x"',
    'Join-Path ([IO.Path]::GetTempPath()) "data\\x"',
    'Join-Path "C:\\Temp\\erp-x" "data\\x"',
  ];
  assert.deepEqual(decisions(temps), all(temps, 'allow'));
  const unsure = ['Join-Path $t "data\\erp.sqlite"', 'Join-Path . "data\\x"', '$t = "."; Join-Path $t "data\\x"', 'Join-Path "' + root + '" "data\\x"'];
  assert.deepEqual(decisions(unsure), all(unsure, 'deny'));
  const reassigned = [
    '$t = Join-Path $env:TEMP "erp-x"; $t = "."; Join-Path $t "data\\erp.sqlite"',
    '$t = $env:TEMP; Set-Variable t .; Join-Path $t "data\\x"',
    '$t = $env:TEMP; $t += "\\..\\.."; Join-Path $t "data\\x"',
  ];
  assert.deepEqual(decisions(reassigned), all(reassigned, 'deny'));
});

test('Join-Path 拼出项目根目录下的 data、backups 再拿去删的照拦，拼到别处的不拦', () => {
  const removes = [
    "Remove-Item -Recurse (Join-Path '" + root + "' 'data')",
    'Remove-Item -Recurse -Force (Join-Path -Path "' + root + '" -ChildPath backups)',
    "$r = '" + root + "'; Remove-Item -Recurse (Join-Path $r 'data')",
    'Remove-Item -Recurse (Join-Path . data)',
  ];
  assert.deepEqual(decisions(removes), all(removes, 'deny'));
  const fine = ["Remove-Item -Recurse (Join-Path $env:TEMP 'data')", "Remove-Item -Recurse (Join-Path '" + root + "' 'src')"];
  assert.deepEqual(decisions(fine), all(fine, 'allow'));
});
