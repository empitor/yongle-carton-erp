// module-sockets 几份测试共用的样例框架：虚构的小项目和单据流转的出口（判定在 module-sockets*.ts）。
import assert from 'node:assert/strict';
import { posix } from 'node:path';
import { resolve } from './module-refs.js';
import type { SocketInput } from './module-sockets.js';

/** 虚构的小项目：样例里给了的文件按样例认，别的照真实项目解析（真有的出口路径） */
export function project(texts: Record<string, string>): SocketInput {
  return {
    files: Object.keys(texts),
    read: (f) => {
      assert.ok(f in texts, '样例里没给这个文件的内容：' + f);
      return texts[f];
    },
    resolve: (from, spec) => {
      const raw = posix.normalize(posix.join(posix.dirname(from), spec)).replace(/\.js$/, '');
      return [raw, raw + '.ts', raw + '.tsx', raw + '/index.ts'].find((c) => c in texts) ?? resolve(from, spec);
    },
  };
}
export const whats = (list: { what: string }[]) => list.map((v) => v.what.replace(/（docs\/.*）$/, ''));

/**
 * 单据流转一个文件引客户产品订单服务端出口里的 name，路径照字不写“sales/…server”的几种写法（Unicode、十六进制转义、续行，
 * 正则里的引号在前、夹注释或名字写转义的算出来的加载）：按文字粗筛的检查不能漏（反斜杠用普通字符串写，tsx 会解开 String.raw）
 */
export const hiddenSalesUses = (name: string): string[] => [
  "import { " + name + " } from '../../sales/\\u0073erver/index.js';\nexport const x = " + name + ';',
  "import { " + name + " } from '../../\\u{73}ales/server/index.js';\nexport const x = " + name + ';',
  "import { " + name + " } from '../../\\x73ales/server/index.js';\nexport const x = " + name + ';',
  "import { " + name + " } from '../../sales/ser\\\nver/index.js';\nexport const x = " + name + ';',
  "const r = /'/;\nimport { " + name + " } from '../../sales/server/index.js';\nexport const x = " + name + ';',
  "export const x = async () => (await import/**/('../../sa' + 'les/server/index.js'))." + name + ';',
  "export const x = () => \\u0072equire('../../sa' + 'les/server/index.js')." + name + ';',
];

export const SALES_SOCKET ='modules/sales/server/sockets/sales-for-flow.ts';
/** 单据流转的出口：一个插座值、一个插座类型，和服务类、实现里的数据形状 */
export const flowSide = {
  'modules/flow/server/sockets/flow-reads.ts': 'export type FlowReads = { list: () => number[] };\nexport type FlowRow = { id: number };',
  'modules/flow/server/service.ts': [
    "import type { FlowReads } from './sockets/flow-reads.js';",
    'export class FlowService {}',
    'export type FlowDraft = { id: number };',
    'export const flowReads: FlowReads = build();',
  ].join('\n'),
  'modules/flow/server/index.ts': [
    "export { FlowService, flowReads, type FlowDraft } from './service.js';",
    "export type { FlowRow } from './sockets/flow-reads.js';",
  ].join('\n'),
  'modules/flow/shared/index.ts': 'export type Status = string;',
};
