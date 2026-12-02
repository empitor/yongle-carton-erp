import { pageRegistry } from '../../core/shared/index.js';

const { readOnly } = pageRegistry.params;

declare global {
  interface ErpPageParamRegistry {
    accounts: ReturnType<typeof readOnly>;
  }
}

pageRegistry.register({
  accounts: { title: '账号管理', group: '系统', rank: 190, read: readOnly },
});
