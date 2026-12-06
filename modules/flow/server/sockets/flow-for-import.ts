/**
 * 插座 flowForImport：单据流转交给识别导入服务端的：存送货单原件、写识别结果、读原件和识别进度，关联到货单时按编号读单据和到货单表头。
 * 共用层给识别导入的是 flowSharedForImport（modules/flow/shared/flow-shared-for-import.ts）。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/flow/tests/sockets/。
 */
import type { z } from 'zod';
import type { Actor, Store } from '../../../core/server/index.js';
import type { FlowDocView } from '../../shared/index.js';
import type { arrivalSourceDocument } from '../../shared/arrival-source-document.js';

/** 原件里存的内容：识别结果、提示词用量、识别时间 */
export type FlowSourceDocument = z.input<typeof arrivalSourceDocument> & { kind?: 'arrival' };

/** 到货原件按编号、按文件指纹（最新一条）或全部（上传时间倒序）读 */
export type ArrivalSourceScope = { ids: readonly string[] } | { hash: string } | { all: true };
/** 到货原件存的内容：识别结果、提示词版本、识别时间、最后一次失败 */
type SourceContent = z.output<typeof arrivalSourceDocument>;

export type FlowForImport = {
  /** 到货原件（不带文件）：编号、文件名、指纹、格式、上传时间和存的内容 */
  arrivalSources: (
    store: Store, scope: ArrivalSourceScope,
  ) => (SourceContent & { id: string; hash: string; format: string; fileName: string; createdAt: string })[];
  /** 到货原件的识别进度：编号 → 失败的状态、识别出来没有 */
  arrivalSourceStates: (store: Store, ids: readonly string[]) => Map<string, { id: string; errorState: string | undefined; recognized: boolean }>;
  /** 一个到货原件的文件和存的内容；没有是 undefined */
  arrivalSourceFile: (
    store: Store, id: string,
  ) => { file_name: string; hash: string; bytes: Uint8Array; document: SourceContent } | undefined;
  /** 到货单（含归档的）的单号、状态、锁没锁：编号 → 表头，找不到的不在里面 */
  arrivalHeads: (store: Store, ids: readonly number[]) => Map<number, { number: string; status: string; locked: boolean }>;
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
