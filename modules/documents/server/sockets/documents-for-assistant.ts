/**
 * 插座 documentsForAssistant：单据导出交给助手的。助手拿 tools 拼工具目录，jobs.status 用 exports 列没交付完的导出。
 * 实现（server/index.ts）标注这个类型；验收测试在 modules/documents/tests/sockets/。
 */
import type { Actor, Store, toolKit } from '../../../core/server/index.js';
import type { DocumentExportStatus } from '../../shared/index.js';

/** 一条导出记录写成给模型看的中文 */
type ExportLine = {
  导出时间: string;
  单据: string;
  格式: string;
  文件名: string;
  交付: string;
  /** 文件过了保存期才有 */
  文件?: string;
  导出编号: string;
};

/**
 * 工具推给页面的事件（助手一轮回复的事件里的一种，emit 由助手给、按它的事件表收紧）：documents.export 直接导出时让页面下载这份文件
 */
export type DocumentsEvents = { effect: { type: 'download'; file: DocumentExportStatus } };

export type DocumentsForAssistant = {
  /**
   * 单据导出的五条工具：documents.templates、documents.preview、documents.status、exports.list 只读；
   * documents.export 是流程类：不带“交付后标记出库/已订货”的直接导出，带的出确认卡片，人点确认后只生成文件
   */
  tools: readonly toolKit.ToolDefinition<toolKit.ToolContext, toolKit.InConversation<toolKit.ToolContext, DocumentsEvents>>[];
  /**
   * 最近的导出（新的在前），每条写成中文：导出属于导出它的账号，超级管理员看全部；pending 只列没交付完的。
   * exports.list 和助手的 jobs.status 都按它
   */
  exports: (
    store: Store,
    actor: Actor,
    query: { pending?: boolean; limit: number; offset: number },
  ) => { total: number; rows: ExportLine[] };
};
