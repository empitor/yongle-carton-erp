import type { FlowApi, FlowKind, FlowPreview } from '../../shared/index.js';
import type { ReadFlow } from './shared-documents';

/**
 * 交给识别导入前端的（收件箱里的到货单）：读、建、改单据，核对入库和确认以后的一句。
 * 只有请求和文字，不带窗口（首屏的识别服务也引；窗口在 flowParts）
 */
export type FlowWebForImport = {
  readFlow: ReadFlow;
  /** 新建一张单据（正文带请求号）：没有采购单的到货、生产任务、送货；完工只走登记完工 */
  createFlow(
    kind: Exclude<FlowKind, 'production'>,
    body: FlowApi['POST /flow/:kind']['body'],
  ): Promise<FlowApi['POST /flow/:kind']['response']>;
  /** 改写还没核对的这张：正文带请求号和打开时的版本号 */
  updateFlow(id: number, body: FlowApi['PUT /flow/:id']['body']): Promise<FlowApi['PUT /flow/:id']['response']>;
  /** 取核对内容：核对入库、不导出直接出库先看库存怎么变 */
  previewFlow(id: number): Promise<FlowPreview>;
  /**
   * 按核对内容确认（第一次确认时记下请求号，没办成再点沿用同一个）。核对期间被别人改了：
   * 最新的核对内容交给 reloaded，再报一句请人再看一遍
   */
  confirmPreview(
    preview: FlowPreview & { requestId?: string },
    reloaded: (next: FlowPreview) => Promise<unknown> | void,
  ): Promise<FlowApi['POST /flow/:id/confirm']['response']>;
  /** 核对确认以后给人看的一句 */
  confirmedMessage(kind: string): string;
};
