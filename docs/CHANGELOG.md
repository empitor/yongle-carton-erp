# 更新日志

只留还没发布的改动。发布时把“未发布”这一节整理成发布说明、贴到 GitHub 发布页，同一次提交里清空；每个版本改了什么看 GitHub 发布页。没做的事见[路线图](计划/路线图.md)。

## 未发布

- 设置“高级”页签第一次打开时，面板里先短暂显示“正在打开…”，再出插件与工具（页签条留着，整页不闪）。
- 服务端模块之间也只经插座（内部整理，行为不变）：给别家、给装配（`<模块>ForApp`）、给助手的接口都写成插座，AI 接入给别家只出窄形状 `AiSettings`、`PromptPresets`，助手经 `inboxForAssistant`、`importForAssistant` 拿收件和导入记录、不再自建别家服务，装配经 `assistantWebForApp`、`assistantPagesForApp` 用助手前端；出口收掉一批旧名，测试改经各模块主人夹具。检查加两条：插座文件不露出别家的实现类型、插座起名标层（服务端原名、前端 `WebFor`、共用层 `SharedFor`）；成员守卫能守插座成员，动态引入接 `.then` 也查。基线 `sockets` 279 → 0。
- 模块规矩：模块之间只经插座沟通、共用层放什么写进 `docs/架构/插座.md`；新检查 `tests/checks/module-sockets.test.ts`（只用插座，基线 `sockets`；插座文件写法、验收测试的位置、引用和成员覆盖）、`tests/checks/module-shared-sides.test.ts`（共用层出口里只有一端用的名字，基础共用层里只有一家在用的名字，基线 `shared-one-side`、`core-shared-owner`），基线都只许变小。财务取数先写成插座：`financeFacts` 标注 `modules/finance-facts/server/sockets/finance-facts.ts` 的类型、实现的形状从插座取，取数测试搬进 `modules/finance-facts/tests/sockets/`。前端模块之间也改成只经插座：各模块 `web/sockets/` 写插座、配验收测试，`src/slots.ts` 从插座值推插槽类型，基础前端加组件类型 `UiComponent`；基线 `sockets` 505 → 397、`shared-one-side` 140 → 126。
- 助手工具归各业务模块（内部整理，助手的命令、界限和行为不变）：财务、单据流转、采购库存、唛头、收件箱、单据导出、识别导入、数据管理、业务总览、系统资料的命令搬回各自模块，经插座 `<模块>ForAssistant` 交给助手；工具写法进基础 `modules/core/server/tool-kit/`；流程类卡片和执行写在定义上、名单留助手；确认卡片按记录种类的写法由各模块插座的 `cards` 交；附件上限和出纳能用的命令搬回助手。基线 `sockets` 397 → 279、`shared-one-side` 119 → 105、`core-shared-owner` 7 → 0。
- 服务端不再有几家共用的读数据插座（内部整理，行为不变）：`flowReads`、`operationsReads`、`salesReads` 拆进各家 `<提供方>For<使用方>`，新开 `flowForFinanceFacts`、`operationsForFinanceFacts`、`salesForFinanceFacts`、`salesForOperations`；几家都有的读法形状放 `sockets/shared-reads.ts`、实现一份；共用层原来的 `salesForOperations` 改叫 `salesSharedForOperations`；`salesForFlow` 去掉和 `records` 重叠的 `products`、`customers`；测试和脚本用 `sales { records, save }`。
- 共用层只放两端都用的（内部整理，行为不变）：只有服务端或只有前端用的定义搬回各模块的 `server/`、`web/`，别家经插座取；基础出口按职责并成 `nameKeys`、`unitMessages`（服务端）和 `pageKit`、`moneyKit`（前端，含 `amountText`）；财务来源合同经 `flowForFinanceFacts.financeContract` 给财务。`shared-one-side` 现在也查出口以外的共用层文件（插座要 `typeof` 的值登记在 `socketContracts`），基线 104 → 1，只剩 `financePermissions` 留基础。
- 模块内聚整理（内部整理，行为不变）：单据流转对采购库存只走插座 `operationsForFlow` 一个，内部经库存窗口 `stock-window.ts`，`stockLedger`、`operationsRegistry` 并进它（采购库存出口 13 → 11）；基础去业务：前端业务插槽的形状下放到使用方各模块 `web/sockets/<模块>-slots.ts`，基础只留 `componentSlot`；删除规划、读写搬进删除归档 `registered-deletion.ts`，基础只留登记和读登记的 `deletionRegistry`；只一两家用的税费拆法、单价写法、含税口径下拉、`useCatalog` 等回到各自模块，基础出口 133 → 128、共用-基础 117 → 116、前端-基础 120 → 118；助手回复事件的形状只在接口表 `ChatEvents`，服务端发事件按 `ChatEmit` 编译核对、页面按同一份认，识别进度 `aiProgressSchema` 归 AI 接入共用层（共用-AI 32 → 33、共用-识别 58 → 57）。
