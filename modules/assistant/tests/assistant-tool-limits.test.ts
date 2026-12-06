// 界限快照：助手工具搬去各业务模块的整个过程中，工具的组、类别、权限、四种账号能不能用、常用、写入怎么走、不可逆、只限本机、
// 要不要密码、说明和参数结构，和四种账号拿到的命令目录都不许变。assistant-tool-limits.json 是动代码前（45753aab）生成的，
// 对不上就是搬家改了行为：改代码，不改快照。真要改界限先问用户。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { z } from 'zod';
import { scopedTimers } from '../../../tests/support/scoped-timers.js';
import { toolLimits } from './assistant-tool-limits.js';

/** 快照里每行只按名字认，别的栏目整行比 */
const frozenShape = z.looseObject({ 工具: z.array(z.looseObject({ 名字: z.string() })) });

test('界限快照：每条工具的组、类别、权限、谁能用、写入方式、不可逆、密码、说明、参数和命令目录都和搬家前一样', (t) => {
  // 有的参数默认“今天”（营业日，按中国时间），会进参数指纹：钉在生成快照那天，换了日子也照样比
  scopedTimers(t, { apis: ['Date'], now: new Date('2026-12-06T04:00:00Z') });
  const frozen: unknown = JSON.parse(readFileSync(new URL('./assistant-tool-limits.json', import.meta.url), 'utf8'));
  const before = new Map(frozenShape.parse(frozen).工具.map((t) => [t.名字, t]));
  const now = toolLimits();
  // 先说清是哪几条变了，再整份比（顺序也算）
  const changed = now.工具.filter((t) => JSON.stringify(before.get(t.名字)) !== JSON.stringify(t)).map((t) => t.名字);
  const gone = [...before.keys()].filter((name) => !now.工具.some((t) => t.名字 === name));
  assert.deepEqual({ changed, gone }, { changed: [], gone: [] });
  assert.deepEqual(now, frozen);
});
