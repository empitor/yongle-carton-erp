import { registries } from '../../core/server/index.js';

registries.operationLabels.register('AI接入', {
  resources: [['/ai/settings', 'AI 设置'], ['/ai/prompt-modules', '提示词'], ['/ai', 'AI 设置']],
});
