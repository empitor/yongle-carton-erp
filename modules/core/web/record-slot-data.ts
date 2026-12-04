/** 装配按提供方出口接入业务类型，基础模块通过这里引用。 */
export interface RecordSlotData {}

export type HintRow = RecordSlotData['hint'];
export type RecordPlan = RecordSlotData['plan'];
export type RecordStep = RecordPlan['steps'][number];
export type RelatedData = RecordSlotData['related'];
