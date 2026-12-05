// 单据的改动记号（基础的 changeTrail）：flow_documents 每次增删改记下单据编号，财务补扫只对照改过的单据。
import type { DatabaseSync } from 'node:sqlite';
import { registries } from '../../../core/server/index.js';

const DOCUMENTS = 'flow_documents';

registries.changeTrail.register('单据流转', {
  trails: [DOCUMENTS],
  install(db) {
    db.exec(`
      CREATE TEMP TRIGGER trail_flow_documents_I AFTER INSERT ON main.flow_documents
      BEGIN SELECT change_trail('flow_documents',NEW.id); END;
      CREATE TEMP TRIGGER trail_flow_documents_U AFTER UPDATE ON main.flow_documents
      BEGIN SELECT change_trail('flow_documents',OLD.id); SELECT change_trail('flow_documents',NEW.id); END;
      CREATE TEMP TRIGGER trail_flow_documents_D AFTER DELETE ON main.flow_documents
      BEGIN SELECT change_trail('flow_documents',OLD.id); END;
    `);
  },
});

/** 这条连接在游标以后增删改过的单据编号（不分种类、状态）；这条连接没装上记号是 null */
export const changedDocuments = (db: DatabaseSync, cursor: number) => registries.changeTrail.since(db, DOCUMENTS, cursor);
