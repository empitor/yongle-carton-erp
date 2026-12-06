import type { FlowApi, FlowKind, FlowPreview } from '../../shared/index.js';
import type { deliverySites } from '../../shared/delivery-plan.js';
import type { flowFieldReferences } from '../../shared/field-references.js';
import type { Tone } from '../../../core/web/index';

/** 能更正、能改说明的已生效单据 */
export type CorrectableKind = 'arrival' | 'delivery' | 'production';

/**
 * 识别导入（到货单）、数据管理、业务总览读写单据和单据的叫法：只有请求和文字，不带窗口
 * （首屏的识别服务也引；窗口在 flowParts）
 */
export type FlowDocuments = {
  readFlow(id: number): Promise<FlowApi['GET /flow/:id']['response']>;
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
  /** 是不是能更正、能改说明的单据种类 */
  isCorrectable(kind: unknown): kind is CorrectableKind;
  /** “更正××单” */
  correctLabel(kind: CorrectableKind): string;
  /** 说明保存完给人看的一句 */
  infoSavedMessage(kind: CorrectableKind, result: { number: string; changed: boolean }): string;
  /** 单据状态的颜色 */
  statusTone(status: string | null | undefined): Tone;
  /**
   * 数据管理页面改单据用的：送货单换客户时厂区和联系方式怎么跟着变（deliverySites）、单据存的状态和叫法（flowStates）、
   * 待核对按单据的叫法（pendingLabels）、存的状态按单据种类一个词说清（storedFlowStatusName）、单据字段引用哪张表（references）
   */
  dataManagement: {
    deliverySites: typeof deliverySites;
    flowStates: Readonly<Record<string, string>>;
    pendingLabels: Readonly<Partial<Record<FlowKind, string>>>;
    storedFlowStatusName: (kind: FlowKind, status: string) => string;
    references: typeof flowFieldReferences;
  };
};
