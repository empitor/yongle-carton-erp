import { pageRegistry } from '../../core/shared/index.js';

const { text, oneOf } = pageRegistry.params;
const importModes = ['order', 'arrival'] as const;
const readImport = (p: URLSearchParams) => ({
  workspace: text(p.get('workspace')),
  mode: oneOf(importModes)(p.get('mode')),
  q: text(p.get('q')),
});

declare global {
  interface ErpPageParamRegistry {
    'ai-import': ReturnType<typeof readImport>;
  }
}

pageRegistry.register({
  'ai-import': { title: 'AI 导入', group: '工作台', rank: 30, read: readImport },
});
