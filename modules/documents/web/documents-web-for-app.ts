// 给装配放进设置总页的模板设置页，合成插座值经 index.ts 对外（设置总页按需加载，这一页跟着它下载）
import DocumentTemplateSettings from './DocumentTemplateSettings';
import type { DocumentsWebForApp } from './sockets/documents-web-for-app';

export const documentsWebForApp: DocumentsWebForApp = { DocumentTemplateSettings };
