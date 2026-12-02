import { pageRegistry } from '../../core/shared/index.js';

const { readOnly } = pageRegistry.params;

declare global {
  interface ErpPageParamRegistry {
    trash: ReturnType<typeof readOnly>;
  }
}

pageRegistry.register({
  trash: { title: '归档', group: '系统', rank: 210, read: readOnly },
});
