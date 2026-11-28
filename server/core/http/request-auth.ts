import type { IncomingMessage } from 'node:http';
import type { Request } from 'express';
import { z } from 'zod';
import type { Actor } from './actor.js';

/** 请求的登录身份、会话和凭证。 */
export interface RequestAuth {
  readonly csrf: string;
  actor(req: IncomingMessage): Actor | null;
  signedIn(req: IncomingMessage): Actor;
  sessionBinding(req: IncomingMessage): string;
  requireCsrf(req: Request): void;
  verifyPassword(req: Request, password: unknown): Promise<Actor>;
}

/** 带本人密码的写请求正文（删除确认、初始化确认）：密码另拿，其余原样留着 */
const withPassword = z.looseObject({ password: z.unknown().optional() });
/**
 * 把正文里的本人密码拆出来：password 交给 RequestAuth.verifyPassword（它查有没有、长不长），
 * input 是其余内容，进各自的服务再按结构校验。
 */
export function splitPassword(body: unknown) {
  const { password, ...input } = withPassword.parse(body ?? {});
  return { password, input };
}
