import { accountDatabase } from '../schema/config.js';
import type { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomInt } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { Request } from 'express';
import { authRouter, type SessionActor, type TemporaryPassword } from './auth-router.js';
import { accountRouter } from './account-router.js';
import { accountRequestRouter } from './account-request-router.js';
import {
  AppError, Throttle, canEnterSuperMode, count, exists,
  forwardedClient, hasProxyHeaders, isSuperMode, localAdministratorActor, many, one,
  openVersionedSqlite, proxyIngress, requireSignedIn, requireSuperModeFor,
  type Actor, type Deployment, type RequestAuth,
} from '../../core/server/index.js';
import { accountLevel, accountPermissions, accountRows, permissionList } from './account-db.js';
import { sessionCookie } from './session-cookie.js';
import { sessionKey, Sessions } from './sessions.js';
import { hashMatches } from './password-hash.js';
import { clientNetwork } from './client-network.js';
import { HashQueue, ServerBusyError, signedInLane, type HashLane } from './hash-queue.js';
import { PASSWORD_MAX_LENGTH } from '../shared/index.js';
import { AUDIT_SOURCE, DAY_MS, HOUR_MS } from '../../core/shared/index.js';
export type AuthOptions = {
  localAdministration?: boolean;
  deployment?: Deployment;
  /** 输错计数表最多记多少条，满了拦新来的（默认 FAILURE_LIMIT） */
  failureLimit?: number;
  /** 核对密码的那道闸（默认按 hash-queue.ts 的上限排队算 scrypt） */
  hashes?: HashQueue;
};
/** 输错计数表的上限：一条约 200 字节，20 万条约 40MB；满了不丢旧的，新来的登录先拦（见 throttle.ts） */
const FAILURE_LIMIT = 200_000;
/** 页面凭证不对时的说法（全站一句） */
const CSRF_EXPIRED = '页面凭证已过期，请刷新页面。';
const { credentialRow, userIdRow, accountListRow, sessionUserRow, requestIdRow, requestListRow } = accountRows;
/** 临时密码几小时内有效 */
const TEMPORARY_PASSWORD_HOURS = 24;
const TEMPORARY_PASSWORD_LIFETIME = TEMPORARY_PASSWORD_HOURS * HOUR_MS;
/** 申请账号、忘记密码的申请留几天，过期自动清掉 */
const ACCOUNT_REQUEST_DAYS = 14;
const ACCOUNT_REQUEST_LIFETIME = ACCOUNT_REQUEST_DAYS * DAY_MS;
/** 页面凭证、密码盐的随机字节数 */
const CSRF_BYTES = 32;
const SALT_BYTES = 24;
/** 验本人密码：一个会话最多连错几次，错了以后锁多久（毫秒） */
const STEP_UP_ATTEMPTS = 5;
const STEP_UP_LOCK_MS = 300_000;
const newSalt = () => randomBytes(SALT_BYTES).toString('hex');
/** 去掉容易读错的 0、O、1、l、i，管理员要口头或发消息告诉对方。约 79 位随机。 */
function temporaryPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz23456789';
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => letters[randomInt(letters.length)]).join(''),
  );
  return groups.join('-');
}
export class AuthManager implements RequestAuth {
  readonly db: DatabaseSync;
  readonly csrf = randomBytes(CSRF_BYTES).toString('hex');
  /** 登录会话（sessions.ts）：部署模式存进账号库（auth_sessions），本机模式只在内存里 */
  readonly sessions: Sessions;
  /** 输错密码的计数（登录、验证本人密码），只清过期的 */
  readonly failures: Throttle;
  /** 每次提交都算的计数（申请账号、忘记密码、被拦时只记一次），满了从最早的丢；和上面分开，见 throttle.ts */
  readonly submissions: Throttle;
  private readonly hashes: HashQueue;
  /** 按请求记下的会话账号和记下时的会话版本（见 sessionActor） */
  private readonly seen = new WeakMap<IncomingMessage, { version: number; actor: SessionActor | null }>();
  constructor(
    file: string,
    readonly now: () => number = Date.now,
    readonly options: AuthOptions = {},
  ) {
    this.failures = new Throttle(now, options.failureLimit ?? FAILURE_LIMIT);
    this.hashes = options.hashes ?? new HashQueue();
    this.submissions = new Throttle(now);
    this.db = openVersionedSqlite(file, accountDatabase);
    this.sessions = new Sessions(this.db, now, options.deployment !== undefined);
  }
  /** 访客地址，限频和申请记录用：从域名进来的按网段（clientNetwork），本机入口就是本机地址 */
  clientAddress(req: Request) {
    if (!proxyIngress(req, this.options.deployment)) return req.ip || 'local';
    const client = forwardedClient(req);
    return client ? clientNetwork(client) : 'proxy';
  }
  /**
   * 新密码的哈希（建首个管理员、建号、改密码、临时密码、申请账号都只经这里），和核对密码过同一道闸（verifyHash）：
   * 排不上回“服务器正忙”，调用方什么都还没写；算的空当里账号、会话、模式可能变了，调用方算完按现在的样子再判
   */
  async hashNewPassword(password: string, lane: HashLane) {
    const salt = newSalt();
    return { salt, hash: (await this.verifyHash(password, salt, lane)).toString('hex') };
  }
  changeCredentials<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  requireAccountAdmin(req: Request) {
    if (req.headers['x-erp-auth-token'] !== this.csrf)
      throw new AppError('页面凭证已过期，请刷新。', 403);
    // 改账号要先进超级管理员模式（本机管理员一直算在模式里）：偷到登录状态的人没有密码就建不了管理员账号。
    // 超级管理员账号没进模式被拦的，在登录记录里记一笔：同一个会话 5 分钟只记一次（清理和登录记录一起，auth-router.ts）
    const actor = this.actor(req);
    if (actor && canEnterSuperMode(actor) && !isSuperMode(actor) && !this.submissions.hit('logged:super-mode-denied:' + this.sessionBinding(req), 1, Throttle.LOG_ONCE_MS))
      this.event(actor.id, 'super-mode-denied');
    return requireSuperModeFor(actor, '管理账号');
  }
  /** 核对密码时算哈希：登录、验本人密码都过同一道闸，按 lane 走优先道或普通道（hash-queue.ts） */
  verifyHash(password: string, salt: string, lane: HashLane) {
    return this.hashes.run(password, salt, lane);
  }
  activeAdmins(excluding?: string) {
    return count(
      this.db,
      "SELECT COUNT(*) FROM users WHERE role='super_admin' AND disabled_at IS NULL AND (? IS NULL OR id<>?)",
      excluding ?? null,
      excluding ?? null,
    );
  }
  listAccounts() {
    return many(this.db, accountListRow, 'SELECT id,name,role,permissions,disabled_at FROM users ORDER BY name').map((u) => ({
      id: u.id,
      name: u.name,
      level: accountLevel(u.role, permissionList(u.permissions)),
      disabled: u.disabled_at !== null,
    }));
  }
  /** 新的临时密码：明文和排队算好的哈希（hashNewPassword），交给 issueTemporaryPassword 写进账号 */
  async newTemporaryPassword(lane: HashLane): Promise<TemporaryPassword> {
    const password = temporaryPassword();
    return { password, ...(await this.hashNewPassword(password, lane)) };
  }
  /** 换成临时密码（newTemporaryPassword 算好的）：24 小时内有效，登录后必须先改，旧会话全部失效。明文只返回给调用方这一次。 */
  issueTemporaryPassword(
    userId: string, name: string, actorId: string, action: string, temporary: TemporaryPassword,
  ) {
    const { password, salt, hash } = temporary;
    this.changeCredentials(() => {
      this.db
        .prepare('UPDATE users SET salt=?,password_hash=?,must_change_password=1,temp_password_expires=? WHERE id=?')
        .run(salt, hash, this.now() + TEMPORARY_PASSWORD_LIFETIME, userId);
      this.sessions.revoke(userId);
      this.db.prepare("DELETE FROM account_requests WHERE kind='reset' AND name=?").run(name);
      this.event(actorId, action);
    });
    return password;
  }
  /** 命令行找回入口：管理员自己忘记密码时在服务器本机运行。先算好临时密码的哈希，再按现在的账号库查人、写入。 */
  async resetPassword(name: string) {
    const temporary = await this.newTemporaryPassword({ priority: true });
    const user = one(this.db, userIdRow, 'SELECT id FROM users WHERE name=?', name);
    if (!user) throw new AppError('账号不存在。', 404);
    return this.issueTemporaryPassword(user.id, name, user.id, 'password-reset-cli', temporary);
  }
  pruneRequests() {
    const before = this.now() - ACCOUNT_REQUEST_LIFETIME;
    const expired = many(this.db, requestIdRow, 'SELECT id FROM account_requests WHERE created_at<=?', before);
    if (!expired.length) return;
    this.db.prepare('DELETE FROM account_requests WHERE created_at<=?').run(before);
    for (const row of expired) this.event(null, 'account-request-expired:' + row.id);
  }
  listRequests() {
    this.pruneRequests();
    return many(
      this.db,
      requestListRow,
      `SELECT r.id,r.kind,r.name,r.note,r.client,r.created_at,u.id AS user_id
       FROM account_requests r LEFT JOIN users u ON u.name=r.name ORDER BY r.created_at,r.id`,
    ).map((r) => ({
      id: r.id,
      kind: r.kind,
      name: r.name,
      note: r.note,
      client: r.client,
      createdAt: new Date(r.created_at).toISOString(),
      nameTaken: r.kind === 'register' && r.user_id !== null,
    }));
  }
  pendingRequests() {
    this.pruneRequests();
    return count(this.db, 'SELECT COUNT(*) FROM account_requests');
  }
  event(id: string | null, action: string) {
    this.db
      .prepare('INSERT INTO auth_events(at,actor_id,action) VALUES(?,?,?)')
      .run(new Date(this.now()).toISOString(), id, action);
  }
  /** 这个请求带的会话键（按入口认 Cookie 名，见 session-cookie.ts）；没带或格式不对是空串 */
  sessionBinding(req: IncomingMessage) {
    const prefix = sessionCookie(req, this.options.deployment).name + '=';
    return sessionKey(
      req.headers.cookie
        ?.split(';')
        .map((x) => x.trim())
        .find((x) => x.startsWith(prefix))
        ?.slice(prefix.length),
    );
  }
  configured() {
    return exists(this.db, 'SELECT id FROM users LIMIT 1');
  }
  /** 业务接口看到的账号。还没改掉临时密码的会话一律当未登录。只看请求头和连接，express 之前的原始请求也能用。 */
  actor(req: IncomingMessage): Actor | null {
    const actor = this.sessionActor(req);
    return actor?.mustChangePassword ? null : actor;
  }
  /** 这个请求登录的账号；没登录（或中途退出了）按 requireSignedIn 报 401 */
  signedIn(req: IncomingMessage): Actor {
    return requireSignedIn(this.actor(req));
  }
  /**
   * 这个请求的会话账号（含还没改掉临时密码的）。关卡、路由、服务各问一次，只在同一段同步执行里记下、只读一次：
   * 一有等待（算哈希、调模型，别的请求可能插进来改了账号）就重读；本进程里开、关、作废会话、进出模式（Sessions.version）也重读。
   */
  sessionActor(req: IncomingMessage): SessionActor | null {
    const seen = this.seen.get(req);
    if (seen?.version === this.sessions.version) return seen.actor;
    // 已记过的那次已排好清掉，不再排
    if (!seen) process.nextTick(() => this.seen.delete(req));
    const actor = this.readSessionActor(req);
    this.seen.set(req, { version: this.sessions.version, actor });
    return actor;
  }
  private readSessionActor(req: IncomingMessage): SessionActor | null {
    const key = this.sessionBinding(req);
    const s = key ? this.sessions.read(key) : undefined;
    if (!s) return null;
    const row = one(
      this.db,
      sessionUserRow,
      'SELECT name,permissions,role,disabled_at,must_change_password FROM users WHERE id=?',
      s.userId,
    );
    const user = row && row.disabled_at === null ? row : undefined;
    const owner =
      !!user &&
      user.role === 'super_admin' &&
      this.options.localAdministration === true &&
      this.localRequest(req);
    const result: SessionActor | null = user
      ? {
          // 登录会话就是页面这个入口；助手、数据管理的入口拿到后换成自己的（audit.ts 的 viaEntry）
          source: AUDIT_SOURCE.page,
          id: s.userId,
          name: user.name,
          permissions: accountPermissions(user.role, user.permissions),
          role: user.role,
          superAdminMode:
            owner || (user.role === 'super_admin' && (s.superUntil || 0) > this.now()),
          superAdminUntil: owner
            ? s.expires
            : user.role === 'super_admin' && (s.superUntil || 0) > this.now()
              ? s.superUntil
              : undefined,
          ...(user.must_change_password ? { mustChangePassword: true } : {}),
        }
      : null;
    return owner && result ? localAdministratorActor(result) : result;
  }
  private localRequest(req: IncomingMessage) {
    if (this.options.deployment && (proxyIngress(req, this.options.deployment) || hasProxyHeaders(req))) return false;
    const remote = req.socket.remoteAddress || '';
    const host = (req.headers.host || '').toLowerCase();
    return (
      ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remote) &&
      /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(host) &&
      !['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto'].some(
        (k) => req.headers[k],
      )
    );
  }
  /**
   * 页面凭证（请求头 X-ERP-Auth-Token）对不对：全站只在这里判断、只有这一句说法。
   * 装配层对所有写接口统一检查（server/http-guards.ts）；读接口也要凭证的路由自己调它。
   */
  requireCsrf(req: Request) {
    if (req.headers['x-erp-auth-token'] !== this.csrf) throw new AppError(CSRF_EXPIRED, 403);
  }
  verifyPassword(req: Request, password: unknown) {
    return this.checkPassword(req, this.signedIn(req), password);
  }
  /**
   * 验本人密码（进超级管理员模式、改密码、删除确认）。按会话计、不看地址：偷到登录状态的人换地址也只有这一个会话的
   * 5 次，又锁不住本人别的会话（本人还能改密码把他踢掉）。算哈希和登录排同一道闸（verifyHash）。
   */
  async checkPassword(req: Request, actor: Actor, password: unknown) {
    const attemptKey = 'step:' + this.sessionBinding(req),
      wait = this.failures.retryAfter(attemptKey, STEP_UP_ATTEMPTS);
    if (wait) {
      // 被限流 5 分钟只记一次
      if (!this.submissions.hit('logged:' + attemptKey, 1, Throttle.LOG_ONCE_MS)) this.event(actor.id, 'step-up-throttled');
      throw new AppError('密码验证次数过多，请' + Throttle.retryMinutes(wait) + '分钟后重试。', 429);
    }
    if (this.failures.full(attemptKey)) throw new ServerBusyError();
    if (typeof password !== 'string' || !password || password.length > PASSWORD_MAX_LENGTH)
      throw new AppError('请输入当前账号密码。');
    // 会话里的账号在库里没有了（被删了）：和会话失效一样，请重新登录
    const user = requireSignedIn(
      one(this.db, credentialRow, 'SELECT salt,password_hash FROM users WHERE id=?', actor.id),
    );
    // 先按输错记下再算（同时发来的不能一起越过 5 次），对了、或者服务器正忙没算成，再退回
    this.failures.failed(attemptKey, STEP_UP_LOCK_MS);
    let hash: Buffer;
    try {
      hash = await this.verifyHash(password, user.salt, signedInLane(req));
    } catch (error) {
      this.failures.forgive(attemptKey);
      throw error;
    }
    // 算的时候会话可能被撤了、账号停用了、密码被改了：会话按现在的样子重读，账号行按编号重读，对不上都算没通过，后面的事不办
    const reread = this.sessionActor(req);
    if (reread?.id !== actor.id) this.failures.forgive(attemptKey);
    const current = requireSignedIn(reread?.id === actor.id && reread);
    const now = one(this.db, credentialRow, 'SELECT salt,password_hash FROM users WHERE id=?', actor.id);
    if (!now || now.salt !== user.salt || now.password_hash !== user.password_hash || !hashMatches(hash, now.password_hash, actor.id)) {
      this.event(actor.id, 'step-up-failed');
      throw new AppError('当前账号密码不正确。', 401);
    }
    this.failures.cleared(attemptKey);
    return current;
  }
  /** 账号的接口（/api/auth），见 auth-router.ts */
  router() {
    return authRouter(this).use(accountRequestRouter(this)).use(accountRouter(this));
  }
  close() {
    this.sessions.close();
    this.db.close();
  }
}
