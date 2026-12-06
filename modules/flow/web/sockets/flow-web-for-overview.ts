import type { Tone } from '../../../core/web/index';
import type { ReadFlow } from './shared-documents';

/** 交给业务总览前端的：今日页导出前读单据，关联记录里单据状态的颜色。只有请求和文字，不带窗口 */
export type FlowWebForOverview = {
  readFlow: ReadFlow;
  /** 单据状态的颜色 */
  statusTone(status: string | null | undefined): Tone;
};
