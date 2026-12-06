/** 几家前端（单据流转、识别导入、助手）共用的显示写法：只有小函数，不带界面件，首屏引了也不多带东西 */
export type OperationsTextReads = {
  /** 金额：千分位、两位小数起，多余尾零去掉；空的、算不出来的写“待定” */
  amountText: (value: string | number | null | undefined) => string;
};
