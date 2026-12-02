import { pageRegistry } from '../../core/shared/index.js';

const { readOnly } = pageRegistry.params;

declare global {
  interface ErpPageParamRegistry {
    guide: ReturnType<typeof readOnly>;
  }
}

pageRegistry.register({
  guide: { title: '使用说明', group: '系统', rank: 220, read: readOnly },
});
