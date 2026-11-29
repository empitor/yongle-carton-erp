# 更新日志

只留还没发布的改动。发布时把“未发布”这一节整理成发布说明、贴到 GitHub 发布页，同一次提交里清空；每个版本改了什么看 GitHub 发布页。没做的事见[路线图](计划/路线图.md)。

## 未发布

### 内部整理

- 保护真实数据的钩子的四份测试（`tests/checks/claude-hooks*.test.mjs`）只在 Windows 上跑：钩子只在开发机上用、按 Windows 的路径写法判断，在服务器打包目录里跑 Linux 全套测试时整份跳过（0.9.6 发布时其中两条在 Linux 上没过）。
- 模块检查加了按终态查的四条（SQL 只碰自己模块的表、基础里没有业务结构、页面只请求自己模块的地址、出口表）和存量基线（`npm run modules:baseline`），终态登记与现状模块表并存在 `tests/checks/module-map.ts`；新生成 `docs/生成/出口表.md`。只动检查和文档，功能不变。
- 模块修复第 1 批（纯搬家，功能不变）：客户、产品、订单、厂区、单据种类的定义和栏目表从 `shared/core/` 搬回 `shared/business/` 各层，页面地址改由各模块登记（`shared/core/pages.ts` 只留引擎）；账号的接口表、正文和密码规则搬进 `shared/accounts/`，密码框不再自带密码规则；收件箱拆成独立模块（`server/inbox/`、`shared/inbox/`、`src/inbox/`），新建订单窗由识别导入经插槽填进收件箱页；凭据加密搬进基础（`server/core/backup/credential-store.ts`）；数据管理模板回 `shared/admin/`。四份模块基线跟着收窄，出口拆并改登记迁前主线快照与迁后精确上限、逐模块严卡且合进主线后自动失活；首屏脚本变小，上限调低。
