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

export const SALES_SOCKET = 'modules/sales/server/sockets/sales-for-flow.ts';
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
