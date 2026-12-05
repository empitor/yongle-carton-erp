// 用到删除归档业务规则的页面、窗口只经 src/deletion-rules.ts 的 loadWithDeletionRules 按需加载（docs/架构/前端约定.md）：
// 规则在按需加载时才装配，别的路先用到 deletionBusiness 就会报“使用删除归档前需要装配业务规则”。
// 拦：从网页入口出发，不经 loadWithDeletionRules(() => import(…)) 就能用到 deletionBusiness 的路（静态引用、没包住的按需加载都算）。
// 按名字查，不按文件：只引了删除归档件里不要规则的部分（如 LifecycleParts.useRecordLifecycle）不算。取数见 deletion-rules-graph.ts。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOADER, pathToRules, RULES_READER } from './deletion-rules-graph.js';

test(`用到删除归档业务规则的代码只经 ${LOADER} 按需加载`, () => {
  const path = pathToRules(true);
  assert.equal(
    path?.join('\n  → '),
    undefined,
    `这条路不经 ${LOADER} 就用到了 ${RULES_READER}：把用到规则的页面、窗口改成 ${LOADER}(() => import(…)) 按需加载，或只引不要规则的部分`,
  );
});

test(`检查认得出用到规则的路：不剪断 ${LOADER} 时能从入口走到 ${RULES_READER}`, () => {
  assert.ok(pathToRules(false), `走不到 ${RULES_READER}：规则文件、读规则的函数改名或搬家了，跟着改 deletion-rules-graph.ts 开头的常量`);
});
