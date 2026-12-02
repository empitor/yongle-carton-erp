import { registries } from '../../../core/server/index.js';

registries.rehearsalTables.register('单据流转', {
  tables: {
    flow_documents: (r) => ({ kind: 'record', module: String(r.kind), id: r.id }),
    purchase_returns: (r) => ({ kind: 'record', module: 'purchase_return', id: r.id }),
  },
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER card_flow_documents_I AFTER INSERT ON main.flow_documents
      BEGIN SELECT card_log('flow_documents',NULL,json_object('kind',NEW.kind,'id',NEW.id)); END;
      CREATE TEMP TRIGGER card_flow_documents_U AFTER UPDATE ON main.flow_documents
      BEGIN SELECT card_log('flow_documents',json_object('kind',OLD.kind,'id',OLD.id),json_object('kind',NEW.kind,'id',NEW.id)); END;
      CREATE TEMP TRIGGER card_flow_documents_D AFTER DELETE ON main.flow_documents
      BEGIN SELECT card_log('flow_documents',json_object('kind',OLD.kind,'id',OLD.id),NULL); END;
      CREATE TEMP TRIGGER card_purchase_returns_I AFTER INSERT ON main.purchase_returns
      BEGIN SELECT card_log('purchase_returns',NULL,json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_purchase_returns_U AFTER UPDATE ON main.purchase_returns
      BEGIN SELECT card_log('purchase_returns',json_object('id',OLD.id),json_object('id',NEW.id)); END;
      CREATE TEMP TRIGGER card_purchase_returns_D AFTER DELETE ON main.purchase_returns
      BEGIN SELECT card_log('purchase_returns',json_object('id',OLD.id),NULL); END;
    `);
  },
});
