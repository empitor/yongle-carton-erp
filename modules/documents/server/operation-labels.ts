import { registries } from '../../core/server/index.js';

registries.operationLabels.register('单据导出', {
  actions: [
    ['POST', /^\/documents\/[^/]+\/complete$/, '确认交付'],
    ['POST', /^\/documents\/preview/, '预览单据排版'],
    ['POST', /^\/documents$/, '导出单据'],
  ],
  resources: [
    ['/documents/templates', '单据模板'],
    ['/documents', '单据导出'],
  ],
});
