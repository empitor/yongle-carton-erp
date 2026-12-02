import { rehearsalTables } from './rehearsal-tables.js';

rehearsalTables.register('基础', {
  tables: {
    record_lifecycle: (r) => ({ kind: 'archive', module: String(r.entity), id: r.record_id }),
  },
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER card_record_lifecycle_I AFTER INSERT ON main.record_lifecycle
      BEGIN SELECT card_log('record_lifecycle',NULL,json_object('entity',NEW.entity,'record_id',NEW.record_id)); END;
      CREATE TEMP TRIGGER card_record_lifecycle_U AFTER UPDATE ON main.record_lifecycle
      BEGIN SELECT card_log('record_lifecycle',json_object('entity',OLD.entity,'record_id',OLD.record_id),json_object('entity',NEW.entity,'record_id',NEW.record_id)); END;
      CREATE TEMP TRIGGER card_record_lifecycle_D AFTER DELETE ON main.record_lifecycle
      BEGIN SELECT card_log('record_lifecycle',json_object('entity',OLD.entity,'record_id',OLD.record_id),NULL); END;
    `);
  },
});
