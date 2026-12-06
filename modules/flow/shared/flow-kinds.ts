import { flowDocHref } from './page-routes.js';

/** 四种单据：到货、生产任务、完工、送货 */
export const flowKinds = ['arrival', 'task', 'production', 'delivery'] as const;
export type FlowKind = (typeof flowKinds)[number];

/** 是不是四种单据之一（到货、生产任务、完工、送货） */
export const isFlowKind = (kind: unknown): kind is FlowKind => flowKinds.some((k) => k === kind);

export { flowDocHref };
