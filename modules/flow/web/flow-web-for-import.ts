// 交给识别导入前端的（插座 sockets/flow-web-for-import.ts），经 index.ts 对外：收件箱的到货单读、建、改、核对入库。只引请求和文字，不带窗口
import { confirmPreview, createFlow, previewFlow, readFlow, updateFlow } from './flow-api';
import { confirmedMessage } from './flow-words';
import type { FlowWebForImport } from './sockets/flow-web-for-import';

export const flowWebForImport: FlowWebForImport = { readFlow, createFlow, updateFlow, previewFlow, confirmPreview, confirmedMessage };
