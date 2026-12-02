import { registries } from '../../core/server/index.js';

registries.rehearsalTables.register('收件箱', {
  tables: {
    inbox_items: (r) => ({ kind: 'record', module: 'inbox', id: r.id }),
  },
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER card_inbox_items_I AFTER INSERT ON main.inbox_items
      BEGIN SELECT card_log('inbox_items',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_inbox_items_U AFTER UPDATE ON main.inbox_items
      BEGIN SELECT card_log('inbox_items',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_inbox_items_D AFTER DELETE ON main.inbox_items
      BEGIN SELECT card_log('inbox_items',json_object('id',OLD.id),NULL); END;
    `);
  },
});
