---
name: ui-check
description: 改完界面后在真实浏览器里看效果：起虚构数据的预览实例（和服务器上一样的部署模式，本机入口或从域名访问），用无头 Chrome 截图或走流程，必要时用内置浏览器给用户看；几路同时改时用固定副本，连真实模型的实例先问用户。界面改动、删除和权限相关改动要“在真实浏览器里看过才算完成”时使用。
---

# 界面实测

界面改动要在真实浏览器里看过才算完成（`docs/界面/总规矩.md`）。用下面这套隔离实例，不要连用户的正式实例（127.0.0.1:3001，那里是真实数据，只能在用户要求时只读查看）。

## 起预览实例

| 场景 | 命令 | 地址 |
|---|---|---|
| 一般界面（本机入口，超级管理员是本机管理员） | `node scripts/ui-check/preview.mjs` | http://127.0.0.1:3199 |
| 服务器上从域名访问（没有本机管理员，删除要超级管理员模式再输密码等） | `node scripts/ui-check/preview.mjs --remote` | http://127.0.0.1:3198 |
| 再起一个 | 上面任一条加 `--port <端口>`（换的是表里那个入口） | 自定 |

- 在后台起（Claude Code 用 Bash 工具的 `run_in_background`，别的工具用各自跑后台命令的办法），等输出 `READY` 那一行或接口 `/api/auth/state` 能连上再继续。
- 实例和服务器上一样开部署模式（虚构域名、虚构备案号，`docs/运维/部署.md`），有两个入口：本机入口（服务器上的维护通道）和从域名访问的入口（`scripts/ui-check/domain-entrance.mts` 当替身 Caddy：照 `scripts/linux/Caddyfile.example` 换成虚构域名、带上访客地址，转给实例的代理入口）。`READY` 行两个地址都写，表里那个在前，另一个是挑的空端口。从域名进来的和服务器上一样：Cookie 叫 `__Host-erp_session`，勾“N 天内自动登录”就管 N 天，页面底部有备案号。本机入口带转发头会被拒（403），要看从域名的样子就开从域名的入口；流程里用 `scripts/ui-check/lib.mjs` 的 `DOMAIN`（`UI_CHECK_DOMAIN_PORT`）。
- 数据是 `scripts/ui-check/server.mts` 造的虚构数据，账号也在那里（虚构管理员、虚构业务员、虚构出纳、只读的虚构只读），每次启动都是全新的。
- 前端源码改了会自动重建，刷新页面即可；**改了服务端或共用代码要重启预览**，否则可能看到旧行为。
- 做过的操作会改掉预览里的数据（比如库存被送货用掉），要干净数据就重启。
- 同一端口不能起两个。3201 以下留给预览（3199、3198、3197）和样式比对（3195）；`npm run test:ui` 的各组用 3201 起的端口，每组两个（本机入口是起始端口加组的序号，从域名的入口再往后排一轮，一共占“组数 × 2”个），几路同时跑时用 `npm run test:ui -- --port 4201 <组>` 指定起始端口错开，各路之间隔开“组数 × 2”以上。
- 预览的 AI 是模型替身：要让助手提出某个方案（比如删除），先往 `POST /__ui-check/replies` 发 `[{ message, toolCalls: [{ name, args }] }]` 排好下一次回复，再在页面上发消息（只有这种实例有这个入口，写法见 `scripts/ui-check/flow-shipping.mjs`）。发 `{ recognition: { chunkDelayMs } }` 能让下一次识别的回复按块慢慢吐，用来看流式识别的进度（`scripts/ui-check/flow-intake.mjs`）。
- 自动流程：`npm run test:ui -- --list` 看有哪些组和各组走什么，改了哪块就跑哪组（写组名或组里任一流程名，如 `npm run test:ui -- production`）；不带组名跑全部，默认同时 6 组（`UI_CHECK_JOBS` 改），约三分钟。组表在 `scripts/ui-check/run.mjs` 的 `groups`，其中 `a11y-1`、`a11y-2`、`a11y-3` 三组（写 `a11y` 一起跑）用 axe 查无障碍，登记（`scripts/ui-check/a11y-known.json`）之外的违规会失败。新界面要把检查写进对应组的 `flow-*.mjs`，别只留临时脚本。
- 删样式、搬样式前后用样式比对（自己起隔离实例，七种宽度和深浅逐元素、逐像素比），用法相关的见 `docs/架构/代码检查.md`“几组手动跑的比对和验证脚本”。
- 流程中途出错时截图目录里留 `FAIL-<流程>-N.png` 和 trace（`npx playwright show-trace` 回放），每组的日志是 `group-<组名>.log`。
- 临时目录用完就删（`scripts/ui-check/temp-dirs.mjs`，名字带建它的进程号）：实例、预览、Chrome 配置在退出时（正常、出错、Ctrl+C）删；`npm run test:ui` 跑完删构建和各组工作目录，截图和日志留一天。被强行结束的（停后台任务、按进程树结束）退出处理不跑，留下的由下次起 `test:ui`、预览、`shot.mjs`、样式比对时按进程号认出来删。

## 几路同时改时：用固定副本

几路同时改代码时，审查和浏览器查看用一份固定副本，不用正在改的主项目。

1. 在草稿目录建副本，复制 `modules server shared src scripts tests public docs` 和根目录的 `package.json package-lock.json tsconfig.json vite.config.ts index.html AGENTS.md`。
2. `node_modules` 用目录联接指向主项目（PowerShell）：`New-Item -ItemType Junction -Path <副本>\node_modules -Target <项目>\node_modules`。
3. 在副本目录里照上面“起预览实例”后台起实例，等输出 `READY`。改了服务端或共用代码要重启实例。
4. 截图、走流程、给助手排模型替身的回复照本技能做；走流程在草稿目录写一个复用 `scripts/ui-check/lib.mjs` 的脚本一次走完，不用内置浏览器一步一步点。
5. 用完照下面“收尾”清理副本。

## 真实模型模式（会调用 DeepSeek、产生费用）

| 场景 | 命令 | 地址 |
|---|---|---|
| 连真实 DeepSeek | `node scripts/ui-check/preview.mjs --real-model` | http://127.0.0.1:3197 |
| 冒烟脚本自测（连假 DeepSeek，配置目录用临时目录） | `node scripts/ui-check/preview.mjs --real-model --fake-deepseek` | http://127.0.0.1:3197 |

- 业务数据照旧是每次新建的虚构种子；不装模型替身，`/__ui-check/replies` 不可用。
- 密钥由用户在这个实例的“设置 → API 配置”里填一次，加密存在测试专用的固定目录（和正式实例的配置目录分开、不在它里面，`preview.mjs` 自己拼路径），重启接着用；实例解开一次后只留在自己进程的内存里（解不开重试几次）。不读、不打印、不复制、不打开那个目录里的任何文件，命令行里不写它的路径（钩子会拦）；启动日志只说“已保存密钥：是/否”。
- 全量场景测试：`node scripts/ui-check/real-suite.mjs`（用法写在文件开头：`--list` 只列场景，`--start --fake` 连假 DeepSeek 自测，`--start --yes` 连真实接口，`--approaches high,low` 选思考档位，`--repeat k` 跑几轮看稳不稳，`--rejudge <结果目录>` 不发请求按现在的判定重判，场景里只看记录的 check 也重算，要查库的照旧）。连真实接口一遍几百上千次请求，跑之前由主智能体估好费用问用户；结尾打印开跑前后的账户余额差额（实际花费，扣费可能晚几分钟才显示）。附件场景用实例的测试入口 `/__real-smoke/files`（上传了几份、删文件请求的状态码）和 `/__real-smoke/drop-files`（在 DeepSeek 上删掉记下的上传，模拟到期），写在 `scripts/ui-check/real-model.mts` 的 `realSmokeHandler`。套件脚本里写死的 `/api` 地址服务端都要挂着，`tests/checks/real-suite-routes.test.ts` 不连模型就查，删改接口漏改套件会报红。
- 冒烟：`node scripts/ui-check/real-smoke.mjs --yes [--port 3197] [--only chat,image]`。只走 HTTP、登录虚构管理员，测查余额、最短对话（要原样抄回 `{"ok":true}`）、虚构表格和 PDF 上传引用再删除、图片内联、录音识别、朗读、搜索、读网页；虚构文件当场现造。每项打印通过或失败和耗时，结尾打印一共发了几次请求。`--yes` 连真实 DeepSeek，跑之前必须由主智能体问过用户（预计不到 0.1 元；命令会弹确认），只发脚本现造的虚构文件。改冒烟脚本自测用 `--fake-deepseek`，不用 `--yes`。

## 截图看页面

```bash
node scripts/ui-check/shot.mjs "#warehouse?kind=finished" "#orders" --user 虚构业务员
```

- 默认连 3199、用虚构管理员；加 `--remote` 连 3198（`--remote` 预览的从域名入口），`--port <端口>` 连别的实例或入口，`--mobile` 用手机尺寸，`--full` 截整页，`--out 目录` 指定保存位置。
- 它打印截图路径、页面上的报错和控制台错误；打开截图亲眼看（Claude Code 用 Read 工具，别的工具用各自看图片的办法）。
- 要点按钮、填表、走完一条流程，就在草稿目录写个小脚本，复用 `scripts/ui-check/lib.mjs` 的 `openChrome`、`login`、`go`（先设 `UI_CHECK_PORT`，从域名访问再设 `UI_CHECK_DOMAIN_PORT`、用 `login(page, 账号, DOMAIN)`，再动态 import lib.mjs）。按钮用 `getByRole('button', { name })` 找，弹窗用 `[role="dialog"][aria-modal="true"]`。打开助手用 `openAssistant`（等助手代码挂上页面再按，直接按 Ctrl+J 可能被吞）；等页面提示用 `notice(page, 文字)`（只认新出现的）；控制台报错用 `checkConsole` 记成问题，不只打印。
- 看深色：主题跟随系统只在打开页面时定一次，换了深浅要**重新载入页面**再截，不然截到的还是浅色。
- 从域名访问的实例（`--remote`）上，管理员改账号、AI 设置、提示词、消息接入、工具开关前要先进超级管理员模式（页面顶上的按钮或账号菜单“系统维护”，密码是虚构管理员的）。

## 给用户看

用户要亲眼看时，用工具自带的浏览器：Claude Code 的内置浏览器用 `preview_start`，选 `.claude/launch.json` 里的 `ui-preview`、`ui-preview-remote` 或 `ui-preview-real-model`（它自己起实例）；别的工具先照上面起好实例，用自带的浏览器打开上表的地址，没有内置浏览器的把地址告诉用户自己打开。浏览器面板被隐藏或卡住时，回到无头截图。

## 收尾

- 汇报时如实说明看了哪些页面、哪些步骤，哪些没看。
- 用完关掉预览实例（停掉后台任务）。
- 截图和临时脚本留在临时目录，不进仓库。
- 清理固定副本：**不要直接递归删除副本**，会顺着 `node_modules` 联接把主项目的依赖删掉。按这个顺序（PowerShell）：
  1. 关掉副本上的测试实例。
  2. 只删联接本身：`(Get-Item <副本>\node_modules).Delete()`。
  3. 确认主项目依赖还在：`Test-Path <项目>\node_modules\.bin` 返回 `True`。
  4. 再删副本：`Remove-Item -Recurse -Force <副本>`。
