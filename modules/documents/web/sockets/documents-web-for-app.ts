/**
 * 插座 documentsWebForApp：装配放进设置总页“单据模板”一栏的模板设置页。
 * 实现在 documents-for-app.ts 标注这个类型；验收测试在 modules/documents/tests/sockets/documents-for-app.test.ts。
 */
import type { UiComponent } from '../../../core/web/index';

export type DocumentsWebForApp = {
  /** 单据模板设置：左边分节编辑，右边看虚构样张，底部保存 */
  DocumentTemplateSettings: UiComponent<Record<string, never>>;
};
