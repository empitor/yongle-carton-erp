// 使用手册按账号读出的章节给别的模块的测试直接调：产品代码里只有系统资料自己用（“使用说明”页、助手的 guide.read），不进出口。
export { readManualFor } from '../server/user-manual.js';
