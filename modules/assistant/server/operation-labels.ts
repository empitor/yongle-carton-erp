import { registries } from '../../core/server/index.js';

registries.operationLabels.register('助手', {
  actions: [
    ['POST', /^\/assistant\/threads\/[^/]+\/chat$/, '和助手对话'],
    ['POST', /^\/assistant\/previews\/[^/]+\/execute$/, '确认助手的操作'],
    ['POST', /^\/assistant\/transcribe$/, '语音转文字'],
  ],
  resources: [['/assistant', '助手']],
});
