import { flowForAssistant as flowForAssistantSocket } from '../../flow/server/index.js';
import { importForAssistant as importForAssistantSocket } from '../../import/server/index.js';
import { inboxForAssistant as inboxForAssistantSocket } from '../../inbox/server/index.js';
import { operationsForAssistant as operationsForAssistantSocket } from '../../operations/server/index.js';
import { overviewForAssistant as overviewForAssistantSocket } from '../../overview/server/index.js';
import { salesForAssistant as salesForAssistantSocket } from '../../sales/server/index.js';
import { financeForAssistant as financeForAssistantSocket } from '../../finance/server/index.js';
import { systemForAssistant as systemForAssistantSocket } from '../../system/server/index.js';
import { documentsForAssistant as documentsForAssistantSocket } from '../../documents/server/index.js';

/*
 * 业务模块窗口：助手用各业务模块交来的插座（flowForAssistant、importForAssistant、inboxForAssistant、
 * operationsForAssistant、overviewForAssistant、salesForAssistant）只经这个文件，别的文件从这里取；只露真在用的成员。
 * 检查 tests/checks/module-socket-windows.test.ts 守着（窗口登记在 module-socket-windows.ts 的 socketWindows）。
 */
export const flowForAssistant: Pick<typeof flowForAssistantSocket,
  | 'cards' | 'documentVersions' | 'draftIds' | 'inventoryConsistency' | 'tools'
> = flowForAssistantSocket;

export const importForAssistant: Pick<typeof importForAssistantSocket,
  | 'importRecords' | 'orderTasks' | 'ownTask' | 'taskView' | 'tools' | 'withSourceParts'
> = importForAssistantSocket;

export const inboxForAssistant: Pick<typeof inboxForAssistantSocket, 'cards' | 'excerpt' | 'items' | 'tools'> = inboxForAssistantSocket;

export const operationsForAssistant: Pick<typeof operationsForAssistantSocket,
  | 'cards' | 'negativeStock' | 'tools' | 'unreadableRecords'
> = operationsForAssistantSocket;

export const overviewForAssistant: Pick<typeof overviewForAssistantSocket, 'historyRefs' | 'recordContext' | 'tools'> = overviewForAssistantSocket;

export const salesForAssistant: Pick<typeof salesForAssistantSocket, 'cards' | 'tools' | 'unassignedProducts'> = salesForAssistantSocket;

export const financeForAssistant: Pick<typeof financeForAssistantSocket,
  | 'inventoryBook' | 'sourceScan' | 'tools' | 'unreadableSources'
> = financeForAssistantSocket;

export const systemForAssistant: Pick<typeof systemForAssistantSocket, 'tools'> = systemForAssistantSocket;

export const documentsForAssistant: Pick<typeof documentsForAssistantSocket, 'exports' | 'tools'> = documentsForAssistantSocket;
