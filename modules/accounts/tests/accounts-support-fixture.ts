// 账号模块主人夹具：别的模块的测试要直接在账号库里加账号、改权限、核对登录记录和会话时经这里，
// 封装账号库 users / auth_events / auth_sessions 的直接 SQL。db 是账号库（AuthManager 的 auth.db，或按路径打开的 users.sqlite）。
import { randomUUID, scryptSync } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { many } from '../../core/server/index.js';
import { HASH_BYTES } from '../server/password-hash.js';
import { rows } from '../schema/rows.js';

/**
 * 账号库里直接加一个账号（不经超级管理员建账号的入口）：密码按程序的算法存哈希，盐是虚构的；
 * permissions 是权限名单，role 默认 admin。返回账号编号。
 */
export function addAccount(
  db: DatabaseSync,
  account: { name: string; password: string; permissions: readonly string[]; role?: string },
) {
  const id = randomUUID(),
    salt = 'fictional-salt-' + account.name;
  db.prepare('INSERT INTO users(id,name,salt,password_hash,permissions,role) VALUES(?,?,?,?,?,?)').run(
    id,
    account.name,
    salt,
    scryptSync(account.password, salt, HASH_BYTES).toString('hex'),
    JSON.stringify(account.permissions),
    account.role ?? 'admin',
  );
  return id;
}

/** 把账号库里所有账号的权限都换成 permissions（测“没有某个权限就拒”） */
export function setAllPermissions(db: DatabaseSync, permissions: readonly string[]) {
  db.prepare('UPDATE users SET permissions=?').run(JSON.stringify(permissions));
}

/** 登录记录（auth_events）全部列，按编号；只要某个动作或某个时间的给条件。条数用 .length */
export function authEventRows(db: DatabaseSync, filter: { action?: string; at?: string } = {}) {
  return many(db, rows.auth_events, 'SELECT * FROM auth_events ORDER BY id').filter(
    (e) => (filter.action === undefined || e.action === filter.action) && (filter.at === undefined || e.at === filter.at),
  );
}

/** 直接记一条指定时间的登录记录（测过期清理） */
export function addAuthEvent(db: DatabaseSync, event: { at: string; actorId: string | null; action: string }) {
  db.prepare('INSERT INTO auth_events(at,actor_id,action) VALUES(?,?,?)').run(event.at, event.actorId, event.action);
}

/** 账号库里存着的会话令牌哈希（auth_sessions.token_hash） */
export const sessionTokenHashes = (db: DatabaseSync) =>
  many(db, rows.auth_sessions.pick({ token_hash: true }), 'SELECT token_hash FROM auth_sessions').map((r) => r.token_hash);
