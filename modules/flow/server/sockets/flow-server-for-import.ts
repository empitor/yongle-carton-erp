/**
 * 插座 flowServerForImport：单据流转交给识别导入服务端的：存送货单原件、写识别结果，关联到货单时按编号读单据。
 * 共用层已有 flowForImport（modules/flow/shared/flow-for-import.ts），所以这里带 Server。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import type { FlowDocView } from '../../shared/index.js';
import type { arrivalSourceDocument } from '../../shared/arrival-source-document.js';

/** 原件里存的内容：识别结果、提示词用量、识别时间 */
export type FlowSourceDocument = z.input<typeof arrivalSourceDocument> & { kind?: 'arrival' };

export type FlowServerForImport = {
  /** 按编号读一张单据（任何种类）；没有报 404 */
  document: (store: Store, id: number) => FlowDocView;
  /** 存一份上传的原件（现在只有到货原件 arrival） */
  insertSource: (
    store: Store,
    source: {
      id: string; kind: 'arrival'; fileName: string; hash: string; format: string; bytes: Uint8Array; document: FlowSourceDocument; actor: Actor;
    },
  ) => void;
  /** 改写原件里存的内容（识别完、识别失败时） */
  updateSourceDocument: (store: Store, id: string, document: FlowSourceDocument) => void;
};
