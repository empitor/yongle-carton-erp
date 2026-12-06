import { flowForOverview as flowForOverviewSocket } from '../../flow/server/index.js';

/*
 * 单据流转窗口：业务总览用插座 flowForOverview 只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowForOverview: Pick<typeof flowForOverviewSocket,
  | 'confirmedFacts' | 'countConfirmed' | 'daily' | 'documents' | 'orderDocuments' | 'parentLinks'
  | 'referencingDocuments' | 'relatedDocumentIds'
> = flowForOverviewSocket;
