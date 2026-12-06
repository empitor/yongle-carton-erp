import { sessionState, type SessionState } from '../shared/session-state.js';

/** 认登录状态的回答：网关错误页或不认识的权限不当作有效会话，认不出返回 null */
export function parseSession(body: unknown): SessionState | null {
  const parsed = sessionState.safeParse(body);
  return parsed.success ? parsed.data : null;
}
