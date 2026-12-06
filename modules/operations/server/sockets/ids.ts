/**
 * 形状（不是插座）：按编号读时给一个编号或一组编号；参数能省的不给是全部。
 * operationsForAdmin、operationsForFlow、operationsForOverview、operationsForDocuments 共用
 */
export type Ids = number | readonly number[];
