// 助手查记录时按人说的旧叫法认单据（只有服务端用，经插座 flowForAdmin 的 matchesFlowSaying 交给数据管理）
import type { FlowKind } from '../../shared/index.js';

/**
 * 人说的旧叫法（以前界面上出现过、助手查记录时还会有人这么说）：只用来认，不再显示。按存的状态比，和以前一样：
 * “已冲销”是撤回的（撤销的、被更正替代的原单都算），“已确认收货”“已确认完工”只是确认了的到货单、完工单。
 */
const flowStatusSayings: Record<string, { status: string; kind?: FlowKind }> = {
  已冲销: { status: 'reversed' },
  已确认收货: { status: 'confirmed', kind: 'arrival' },
  已确认完工: { status: 'confirmed', kind: 'production' },
};
/** 按旧叫法认一张单据；说的不是旧叫法返回 undefined（交给界面叫法 matchesFlowStatus 去比） */
export function matchesFlowSaying(row: { status?: string; replacedBy?: unknown }, kind: FlowKind, word: string) {
  const saying = Object.hasOwn(flowStatusSayings, word) ? flowStatusSayings[word] : undefined;
  return saying && row.status === saying.status && (!saying.kind || saying.kind === kind);
}
