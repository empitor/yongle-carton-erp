# 更新日志

只留还没发布的改动。发布时把“未发布”这一节整理成发布说明、贴到 GitHub 发布页，同一次提交里清空；每个版本改了什么看 GitHub 发布页。没做的事见[路线图](计划/路线图.md)。

## 未发布

- 模块规矩：模块之间只经插座沟通、共用层放什么写进 `docs/架构/插座.md`；新检查 `tests/checks/module-sockets.test.ts`（只用插座，基线 `sockets`；插座文件写法、验收测试的位置、引用和成员覆盖）、`tests/checks/module-shared-sides.test.ts`（共用层出口里只有一端用的名字，基础共用层里只有一家在用的名字，基线 `shared-one-side`、`core-shared-owner`），基线都只许变小。财务取数先写成插座：`financeFacts` 标注 `modules/finance-facts/server/sockets/finance-facts.ts` 的类型、实现的形状从插座取，取数测试搬进 `modules/finance-facts/tests/sockets/`。前端模块之间也改成只经插座：各模块 `web/sockets/` 写插座、配验收测试，`src/slots.ts` 从插座值推插槽类型，基础前端加组件类型 `UiComponent`，含税口径下拉搬进基础（`FieldKit.TaxModeSelect`）；基线 `sockets` 505 → 397、`shared-one-side` 140 → 126。
- 助手工具归各业务模块（内部整理，助手的命令、界限和行为不变）：财务、单据流转、采购库存、唛头、收件箱、单据导出、识别导入、数据管理、业务总览、系统资料的命令搬回各自模块，经插座 `<模块>ForAssistant` 交给助手；工具写法进基础 `modules/core/server/tool-kit/`；流程类卡片和执行写在定义上、名单留助手；确认卡片按记录种类的写法由各模块插座的 `cards` 交；附件上限和出纳能用的命令搬回助手。基线 `sockets` 397 → 279、`shared-one-side` 119 → 105、`core-shared-owner` 7 → 0。
