import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { one } from '../../core/server/index.js';
import { HOUR_MS } from '../../core/shared/index.js';
import { accountRows } from './account-db.js';

/*
 * 登录会话：开、读、关一个、作废某账号的、清过期、进出超级管理员模式都只在这里，AuthManager 持有一份（auth.ts），
 * 路由经它调这些方法，不直接碰内存表和 auth_sessions。
 * 会话在内存表里，部署模式另存账号库的 auth_sessions（只存令牌哈希，正常重启后还在）；本机模式只在内存，重启要重新登录。
 * 从开起固定到期、不续，到点即过期（只在 over 判）。超级管理员模式只记在内存里，重启要重进。
 */

type Session = { userId: string; expires: number; superUntil?: number };

/** 会话令牌的随机字节数：Cookie 里是它的十六进制 */
const TOKEN_BYTES = 32;
const TOKEN_FORMAT = new RegExp('^[a-f0-9]{' + TOKEN_BYTES * 2 + '}$');
const tokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

/** Cookie 里的令牌换成会话的键（令牌哈希，内存表和库里都按它存）；格式不对的是空串 */
export const sessionKey = (token: string | undefined) => (token && TOKEN_FORMAT.test(token) ? tokenHash(token) : '');

export class Sessions {
  private readonly live = new Map<string, Session>();
  private readonly cleanup?: NodeJS.Timeout;
  private changes = 0;
  /** 本进程里开、关、作废会话，进出模式各加一：AuthManager 按请求记下的账号看它变了就重读 */
  get version() {
    return this.changes;
  }
  /** persist：部署模式，会话存进账号库，开着时每小时清一次到点的 */
  constructor(
    private readonly db: DatabaseSync,
    private readonly now: () => number,
    private readonly persist: boolean,
  ) {
    if (!persist) return;
    this.prune();
    this.cleanup = setInterval(() => {
      try { this.prune(); } catch { console.warn('未能清理过期登录会话，将在下次检查时重试。'); }
    }, HOUR_MS);
    this.cleanup.unref();
  }
  /** 开一个会话，lifetime 是从现在起管多久；返回令牌（写进 Cookie，只此一次拿到原文） */
  open(userId: string, lifetime: number) {
    const token = randomBytes(TOKEN_BYTES).toString('hex'),
      key = tokenHash(token),
      expires = this.now() + lifetime;
    this.changes++;
    if (this.persist) {
      this.prune();
      this.db.prepare('INSERT INTO auth_sessions(token_hash,user_id,expires) VALUES(?,?,?)').run(key, userId, expires);
    }
    this.live.set(key, { userId, expires });
    return token;
  }
  /** 按键读会话；到点的、被撤的读不到。部署模式每次都查库：别的进程（服务器上命令行找回密码）撤掉的令牌这边也马上不认 */
  read(key: string): Session | undefined {
    const session = this.persist ? this.stored(key) : this.live.get(key);
    if (!session || this.over(session.expires)) {
      this.live.delete(key);
      if (session && this.persist) this.prune();
      return undefined;
    }
    this.live.set(key, session);
    return session;
  }
  /** 关掉一个会话（退出登录） */
  end(key: string) {
    this.changes++;
    this.live.delete(key);
    if (this.persist) this.db.prepare('DELETE FROM auth_sessions WHERE token_hash=?').run(key);
  }
  /** 作废一个账号的会话（改密码、停用、删除、重置密码）；except 是留下的那个（改密码的这台） */
  revoke(userId: string, except = '') {
    this.changes++;
    for (const [key, session] of this.live)
      if (session.userId === userId && key !== except) this.live.delete(key);
    // 本机找回密码脚本也须让部署进程中的旧令牌失效（表一直在，本机模式里是空的）
    this.db.prepare('DELETE FROM auth_sessions WHERE user_id=? AND token_hash<>?').run(userId, except);
  }
  /** 进出超级管理员模式：until 是模式到哪一刻（退出给 0）；会话不在了（到点、被撤）返回 false */
  superMode(key: string, until: number) {
    const session = this.read(key);
    this.changes++;
    if (session) session.superUntil = until;
    return session !== undefined;
  }
  /** 关服务：停掉定时清理，清空内存表（部署模式库里的留着，重启后还认） */
  close() {
    clearInterval(this.cleanup);
    this.live.clear();
  }
  /** 到点即过期：过期只在这里判，清理的 SQL（expires<=?）照它写 */
  private over(expires: number, now = this.now()) {
    return expires <= now;
  }
  private prune() {
    const now = this.now();
    this.db.prepare('DELETE FROM auth_sessions WHERE expires<=?').run(now);
    for (const [key, session] of this.live) if (this.over(session.expires, now)) this.live.delete(key);
  }
  /** 库里有这个会话时：内存里有就用内存的（带着超级管理员模式），没有（重启过）按库里的认回来 */
  private stored(key: string): Session | undefined {
    const row = one(this.db, accountRows.sessionRow, 'SELECT user_id,expires FROM auth_sessions WHERE token_hash=?', key);
    return row ? (this.live.get(key) ?? { userId: row.user_id, expires: row.expires }) : undefined;
  }
}
