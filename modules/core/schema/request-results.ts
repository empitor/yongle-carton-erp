import type { DatabaseSync } from 'node:sqlite';

/** 在升级事务内转换防重复提交的结果，原行和其它请求字段保持原样。 */
export function migrateStoredRequestResults(db: DatabaseSync, kind: string, update: () => void) {
  db.exec('CREATE TEMP TABLE stored_request_results(request_row INTEGER PRIMARY KEY, result TEXT NOT NULL)');
  db.prepare('INSERT INTO stored_request_results SELECT rowid,result FROM operation_requests WHERE kind=?').run(kind);
  update();
  db.exec(`UPDATE operation_requests SET result=s.result
    FROM stored_request_results s WHERE operation_requests.rowid=s.request_row;
    DROP TABLE stored_request_results;`);
}
