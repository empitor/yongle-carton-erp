import { salesRecordEntities } from '../../sales/shared/deletion-display.js';
import { operationsRecordEntities } from './deletion-display.js';

/** 六类可以批量归档、恢复的档案，由各主人提供记录种类。 */
export const recordEntities = [...salesRecordEntities, ...operationsRecordEntities] as const;
export type RecordEntity = (typeof recordEntities)[number];
