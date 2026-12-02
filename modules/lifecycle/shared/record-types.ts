/** 各类业务记录的对外读取结果，由业务装配补齐。 */
export interface BusinessRecordOf {}

/** 删除归档可处理的单据种类，由业务装配补齐。 */
export interface LifecycleDocuments {}

export type RecordEntity = keyof BusinessRecordOf;
export type FlowKind = keyof LifecycleDocuments;
