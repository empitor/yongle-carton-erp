import type { z } from 'zod';
import type { flowSharedForImport } from '../../flow/shared/index.js';

type SourceDocument = z.output<typeof flowSharedForImport.arrivalSourceDocument>;
export type ReceiptResult = NonNullable<SourceDocument['result']>;

/** 到货原件读取和识别接口返回的文件信息与识别结果。 */
export type ArrivalSource = SourceDocument & {
  id: string;
  fileName: string;
  hash: string;
  format: string;
  createdAt: string;
};
