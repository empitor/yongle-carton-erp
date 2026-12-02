import { registries } from '../../core/server/index.js';

registries.operationLabels.register('删除归档', {
  actions: [
    ['POST', /^\/deletions\/preview$/, '删除前预览'],
    ['POST', /^\/deletions\/execute$/, '删除'],
  ],
  resources: [['/deletions', '删除']],
});
