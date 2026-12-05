import type { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { defaultDbPath, exists, registerVersionedSqlite, type VersionedSqliteSpec } from '../../core/server/index.js';

/**
 * 删掉登录会话（会话是能冒用的凭证）：完整备份的账号库副本、升级前备份、补丁回滚时换下来留存的账号库都不带它，
 * 恢复或换回以后所有人重新登录。副本可能是别的版本，没有这张表就不做。
 */
function clearSessions(db: DatabaseSync) {
  if (exists(db, "SELECT 1 FROM sqlite_schema WHERE type='table' AND name='auth_sessions'"))
    db.exec('PRAGMA secure_delete=ON; DELETE FROM auth_sessions;');
}

/**
 * 第 2 步：账号权限里去掉 import:restore（从来没有地方查它，权限名单也删了；不去掉的话按名单读权限会报库里数据不对）。
 * 只改带它的行，其余权限按原来的顺序留着，写回的样子和程序写的一样（JSON 数组、没有空格）。
 */
const dropImportRestore: VersionedSqliteSpec['steps'][number] = {
  version: 2,
  name: '账号权限去掉没人检查的 import:restore',
  up: (db) =>
    db.exec(`UPDATE users SET permissions=(
        SELECT json_group_array(value ORDER BY key) FROM json_each(users.permissions) WHERE value<>'import:restore')
      WHERE EXISTS (SELECT 1 FROM json_each(users.permissions) WHERE value='import:restore')`),
};

/**
 * 账号库的结构，基线是 0.9.0 的第 1 版。0.8.4 留下的（没记版本）打开时删掉重建，程序回到“首次使用、建立管理员”；
 * 以后改结构在 steps 加一步，账号留着（规矩见 modules/core/server/backup/versioned-sqlite-spec.ts 开头）。
 * auth_sessions 是部署模式的登录会话（本机模式不用，表照样建）。
 */
export const accountDatabase: VersionedSqliteSpec = {
  label: '账号库',
  baseline: 1,
  steps: [dropImportRestore],
  scrubBackup: clearSessions,
  create(db) {
    db.exec(`-- 账号、角色、权限、临时密码到期（角色和申请种类在 modules/core/shared/accounts.ts）
      CREATE TABLE users(
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        salt TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        permissions TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin' CHECK(role IN ('admin','super_admin')),
        disabled_at TEXT,
        must_change_password INTEGER NOT NULL DEFAULT 0,
        temp_password_expires INTEGER);
      -- 账号和登录记录，登录类留 90 天；助手排查工具读它
      CREATE TABLE auth_events(id INTEGER PRIMARY KEY,at TEXT NOT NULL,actor_id TEXT,action TEXT NOT NULL);
      -- 待处理的账号申请（申请账号和忘记密码），密码只存哈希；处理后立即删除，结果记在 auth_events；没处理的 14 天清掉
      CREATE TABLE account_requests(
        id TEXT PRIMARY KEY,
        kind TEXT NOT NULL CHECK(kind IN ('register','reset')),
        name TEXT NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        salt TEXT,
        password_hash TEXT,
        client TEXT NOT NULL,
        created_at INTEGER NOT NULL);
      CREATE UNIQUE INDEX account_requests_reset ON account_requests(name) WHERE kind='reset';
      -- 部署模式的登录会话，只存令牌哈希（本机模式不用，表照样建）。表名和“删光就是清空会话”的做法不许改，补丁回滚靠它
      CREATE TABLE auth_sessions(token_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL);
      CREATE INDEX auth_sessions_user ON auth_sessions(user_id);
      CREATE INDEX auth_sessions_expires ON auth_sessions(expires);`);
  },
};
/** 账号库的默认位置：业务库所在目录下的 security/users.sqlite（server/index.ts、server/maintenance.ts 装配时都用它） */
export const defaultAccountPath = () => join(dirname(defaultDbPath), 'security', 'users.sqlite');
// 默认位置登记进配置库登记表：恢复备份的维护命令行不打开账号库，靠这一条认出备份里的 security/users.sqlite 是账号库、支持到第几版
registerVersionedSqlite('账号', accountDatabase, defaultAccountPath);

