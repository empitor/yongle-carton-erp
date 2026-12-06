// docs/生成/ 下每份文档的位置和生成全文的函数（用到才生成，只要路径的不必全生成一遍）：npm run docs:gen（scripts/docs-gen.ts）照这里写文件，
// tests/checks/docs-generated.test.ts 照这里重新生成一遍和仓库里的比。新加一份生成的文档在这里登记。
import { API_DOC, apiDoc } from './api-doc.js';
import { EXPORT_DOC, exportDoc } from './export-doc.js';
import { MODULE_DOC, moduleDoc } from './module-doc.js';
import { PAGE_DOC, pageDoc } from './page-doc.js';
import { SCHEMA_DOC, schemaDoc } from './schema-doc.js';

export const generatedDocs = () => [
  { path: SCHEMA_DOC, text: schemaDoc },
  { path: MODULE_DOC, text: moduleDoc },
  { path: EXPORT_DOC, text: exportDoc },
  { path: API_DOC, text: apiDoc },
  { path: PAGE_DOC, text: pageDoc },
];
