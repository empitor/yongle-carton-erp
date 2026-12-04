import { rows } from '../schema/rows.js';
// 只管：按账号的助手设置（一个账号一组“名字 → 值”），比如自动记忆开没开、思考档位。放在助手设置库（ai-tools/tools.sqlite），
// 不进业务库（长期记忆在业务库，memory-store.ts）：它们是设置不是数据，初始化、恢复业务库快照都不动它们。
// 表 assistant_account_settings 在 schema/tools.ts 建（配置库的建表语句只放在规格那个文件里）。新的设置项不用改表，换个名字存就行。
import type { DatabaseSync } from 'node:sqlite';
import { many, one } from '../../core/server/index.js';

export class AssistantAccountSettings {
  constructor(private readonly db: DatabaseSync) {}
  /** 没存过返回 undefined，由用的地方决定默认值。 */
  get(userId: string, name: string): string | undefined {
    const row = one(this.db, rows.assistant_account_settings.pick({ value: true }), 'SELECT value FROM assistant_account_settings WHERE user_id=? AND name=?', userId, name);
    return row?.value;
  }
  set(userId: string, name: string, value: string) {
    this.db
      .prepare(
        'INSERT INTO assistant_account_settings(user_id,name,value,updated_at) VALUES(?,?,?,?) ' +
          'ON CONFLICT(user_id,name) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at',
      )
      .run(userId, name, value, new Date().toISOString());
  }
  /** 存过设置的账号（每日清理据此找出已删账号留下的，account-cleanup.ts） */
  users() {
    return many(this.db, rows.assistant_account_settings.pick({ user_id: true }), 'SELECT DISTINCT user_id FROM assistant_account_settings').map(
      (r) => r.user_id,
    );
  }
  /** 把一个账号的设置全删掉：账号删掉以后由每日清理调（account-cleanup.ts，业务库那边提交以后再删）。 */
  forgetAccount(userId: string) {
    this.db.prepare('DELETE FROM assistant_account_settings WHERE user_id=?').run(userId);
  }
}
