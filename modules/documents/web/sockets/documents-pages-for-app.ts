/**
 * 插座 documentsPagesForApp：装配从 pages.ts 按需加载、填进基础插槽 DocumentExport 的单据导出窗（送货单、订货单）。
 * 实现在 DocumentExport.tsx 标注这个类型；验收测试在 modules/documents/tests/sockets/documents-pages-for-app.test.ts。
 */
import type { UiComponent } from '../../../core/web/index';

/** 要导出的送货单：编号、单号、版本号，状态决定导出是不是出库 */
export type DeliveryDoc = { id: number; number: string; version: number; status?: string };

/** 导出窗：送货单给单据，订货单给几张采购单；导出完成 done 带一句结果，窗口由调用方关 */
export type DocumentExportProps = { close(): void; done(message: string): void } & (
  | { kind: 'delivery'; doc: DeliveryDoc }
  | { kind: 'purchase'; purchaseIds: number[] }
);

export type DocumentsPagesForApp = {
  DocumentExport: UiComponent<DocumentExportProps>;
};
