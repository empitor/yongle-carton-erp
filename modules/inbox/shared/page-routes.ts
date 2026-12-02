import { pageRegistry } from '../../core/shared/index.js';

const { posInt, text } = pageRegistry.params;
const readInbox = (p: URLSearchParams) => ({ item: posInt(p.get('item')), q: text(p.get('q')) });

declare global {
  interface ErpPageParamRegistry {
    inbox: ReturnType<typeof readInbox>;
  }
}

pageRegistry.register({
  inbox: { title: '收件箱', group: '工作台', rank: 20, read: readInbox },
});
