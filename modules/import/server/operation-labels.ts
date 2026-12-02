import { registries } from '../../core/server/index.js';

registries.operationLabels.register('识别导入', {
  actions: [
    ['POST', /^\/ai\/imports\/upload$/, '上传识别文件'],
    ['POST', /^\/ai\/imports\/batch$/, '归档或恢复识别文件'],
    ['POST', /^\/ai\/imports\/delete-many$/, '永久删除识别文件'],
    ['POST', /^\/ai\/imports\/[^/]+\/preview$/, '导入前预览'],
    ['POST', /^\/ai\/imports\/[^/]+\/execute$/, '执行导入'],
    ['POST', /^\/ai\/imports\/[^/]+\/(analyze|enqueue)$/, '开始识别'],
  ],
  resources: [
    ['/flow/sources', '送货单原件'],
    ['/ai/imports', 'AI 识别'],
  ],
});
