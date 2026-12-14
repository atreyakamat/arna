import crypto from 'crypto';
import { Request, Response } from 'express';
import Database from 'better-sqlite3';
import { AppConfig } from '../config';
import { ActorContext, HttpError, RoleCode, getActorContext } from './taskService';
import { writeAuditLog } from './auditService';
import { nowUtcIso } from '../utils/time';

export type AuthMethod = 'DEMO_HEADER' | 'SESSION_TOKEN';

export interface AuthResolutionResult {
  actor: ActorContext;
  authMethod: AuthMethod;
  isDemoAuth: boolean;
  sessionId?: string;
  csrfToken?: string;
  mustChangePassword?: boolean;
}

export const SESSION_COOKIE_NAME = 'morii_session';
const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

// ==========================================
// Password Hashing (Node crypto.scrypt)
// ==========================================

export function validatePasswordStrength(password: string): void {
  if (typeof password !== 'string' || password.length < 8) {
    throw new HttpError(400, 'Password must be at least 8 characters long.');
  }
  if (password.length > 128) {
    throw new HttpError(400, 'Password must not exceed 128 characters.');
  }
}

export function hashPassword(password: string): string {
  validatePasswordStrength(password);
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export function verifyPassword(password: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || typeof password !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

// ==========================================
// Token Hashing, Cookies & CSRF
// ==========================================

export function hashToken(rawToken: string, config: AppConfig): string {
  const secret = config.sessionSecret || 'morii-ephemeral-fallback';
  return crypto.createHmac('sha256', secret).update(rawToken).digest('hex');
}

export function parseCookies(req: Request): Record<string, string> {
  const header = req.headers.cookie;
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function shouldUseSecureCookie(req: Request, config: AppConfig): boolean {
  if (config.cookieSecure === 'true') return true;
  if (config.cookieSecure === 'false') return false;
  if (req.secure) return true;
  const fwdProto = req.header('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  return fwdProto === 'https';
}

export function setSessionCookie(
  res: Response,
  req: Request,
  config: AppConfig,
  rawToken: string,
  maxAgeMs: number
): void {
  res.cookie(SESSION_COOKIE_NAME, rawToken, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req, config),
    path: '/',
    maxAge: maxAgeMs,
  });
}

export function clearSessionCookie(res: Response, req: Request, config: AppConfig): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: shouldUseSecureCookie(req, config),
    path: '/',
  });
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function assertSameOriginIfPresent(req: Request, config: AppConfig): void {
  const origin = req.header('origin')?.trim();
  if (!origin) return;

  let originHost = '';
  try {
    originHost = new URL(origin).host.toLowerCase();
  } catch {
    throw new HttpError(403, 'Invalid request Origin header.');
  }

  const allowed = (config.allowedOrigins || []).map((o) => o.toLowerCase());
  if (allowed.includes(origin.toLowerCase()) || allowed.includes(originHost)) {
    return;
  }

  const reqHost = (req.header('x-forwarded-host') || req.header('host') || '')
    .split(',')[0]
    .trim()
    .toLowerCase();
  if (reqHost && originHost === reqHost) {
    return;
  }

  throw new HttpError(403, 'Cross-origin state-changing request rejected.');
}

export function assertCsrfForSession(req: Request, auth: AuthResolutionResult, config: AppConfig): void {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return;
  }
  assertSameOriginIfPresent(req, config);
  if (auth.authMethod !== 'SESSION_TOKEN') {
    return;
  }
  const provided = req.header('x-csrf-token')?.trim() || '';
  const expected = auth.csrfToken || '';
  if (!provided || !expected || !timingSafeEqualStr(provided, expected)) {
    throw new HttpError(403, 'Invalid or missing CSRF token.');
  }
}

// ==========================================
// Login Rate Limiter (In-Memory Sliding Window)
// ==========================================

const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_KEY = 5;
const MAX_FAILS_PER_IP = 20;
const failureBuckets = new Map<string, number[]>();

function pruneBucket(key: string, nowMs: number): number[] {
  const arr = (failureBuckets.get(key) || []).filter((ts) => nowMs - ts < RATE_WINDOW_MS);
  if (arr.length === 0) failureBuckets.delete(key);
  else failureBuckets.set(key, arr);
  return arr;
}

export function getClientIp(req: Request): string {
  return (req.ip || req.socket.remoteAddress || 'unknown').trim();
}

export function checkLoginRateLimit(ip: string, identifier: string): void {
  const nowMs = Date.now();
  const idKey = `id:${ip}:${identifier.toLowerCase()}`;
  const ipKey = `ip:${ip}`;
  const idHits = pruneBucket(idKey, nowMs);
  const ipHits = pruneBucket(ipKey, nowMs);

  if (idHits.length >= MAX_FAILS_PER_KEY || ipHits.length >= MAX_FAILS_PER_IP) {
    const oldest = Math.min(...(idHits.length >= MAX_FAILS_PER_KEY ? idHits : ipHits));
    const retryAfterSec = Math.max(1, Math.ceil((RATE_WINDOW_MS - (nowMs - oldest)) / 1000));
    const err = new HttpError(
      429,
      `Too many failed login attempts. Please try again in ${retryAfterSec} seconds.`
    );
    (err as HttpError & { retryAfterSec?: number }).retryAfterSec = retryAfterSec;
    throw err;
  }
}

export function recordLoginFailure(ip: string, identifier: string): void {
  const nowMs = Date.now();
  for (const key of [`id:${ip}:${identifier.toLowerCase()}`, `ip:${ip}`]) {
    const arr = pruneBucket(key, nowMs);
    arr.push(nowMs);
    failureBuckets.set(key, arr);
  }
}

export function clearLoginFailures(ip: string, identifier: string): void {
  failureBuckets.delete(`id:${ip}:${identifier.toLowerCase()}`);
}

export function resetLoginRateLimiterForTests(): void {
  failureBuckets.clear();
}

// ==========================================
// Authentication Strategies
// ==========================================

export interface AuthenticationStrategy {
  readonly method: AuthMethod;
  authenticate(req: Request, db: Database.Database, config: AppConfig): AuthResolutionResult | null;
}

export function isDemoAuthEnabled(config: AppConfig): boolean {
  if (typeof config.demoAuthEnabled === 'boolean') {
    return config.demoAuthEnabled;
  }
  return config.nodeEnv !== 'production';
}

export class SessionTokenAuthStrategy implements AuthenticationStrategy {
  readonly method: AuthMethod = 'SESSION_TOKEN';

  authenticate(req: Request, db: Database.Database, config: AppConfig): AuthResolutionResult | null {
    const authHeader = req.header('authorization')?.trim();
    if (authHeader) {
      throw new HttpError(
        501,
        'Bearer token authentication is not supported; use cookie session authentication.'
      );
    }

    const cookies = parseCookies(req);
    const rawToken = cookies[SESSION_COOKIE_NAME];
    if (!rawToken) {
      return null;
    }

    const tokenHash = hashToken(rawToken, config);
    const row = db
      .prepare(
        `SELECT s.id as sessionId, s.user_id as userId, s.csrf_token as csrfToken,
                s.last_activity_at as lastActivityAt, s.expires_at as expiresAt, s.revoked_at as revokedAt,
                u.name as userName, u.is_active as isActive, u.must_change_password as mustChangePassword,
                r.code as roleCode
         FROM user_sessions s
         JOIN users u ON u.id = s.user_id
         JOIN roles r ON r.id = u.role_id
         WHERE s.token_hash = ?`
      )
      .get(tokenHash) as
      | {
          sessionId: string;
          userId: string;
          csrfToken: string;
          lastActivityAt: string;
          expiresAt: string;
          revokedAt: string | null;
          userName: string;
          isActive: number;
          mustChangePassword: number;
          roleCode: RoleCode;
        }
      | undefined;

    if (!row) {
      throw new HttpError(401, 'Invalid or expired session. Please log in again.');
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    if (row.revokedAt || row.isActive !== 1) {
      if (!row.revokedAt) {
        db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ?').run(nowIso, row.sessionId);
      }
      throw new HttpError(401, 'Session has been revoked or account is disabled.');
    }

    const expiresMs = Date.parse(row.expiresAt);
    const lastActivityMs = Date.parse(row.lastActivityAt);
    const idleLimitMs = (config.sessionIdleMinutes || 480) * 60 * 1000;

    if (!Number.isFinite(expiresMs) || nowMs >= expiresMs || (Number.isFinite(lastActivityMs) && nowMs - lastActivityMs >= idleLimitMs)) {
      db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ?').run(nowIso, row.sessionId);
      throw new HttpError(401, 'Session expired due to timeout. Please log in again.');
    }

    // Throttle last_activity_at DB writes to once per 60 seconds
    if (!Number.isFinite(lastActivityMs) || nowMs - lastActivityMs > 60_000) {
      db.prepare('UPDATE user_sessions SET last_activity_at = ? WHERE id = ?').run(nowIso, row.sessionId);
    }

    return {
      actor: {
        id: row.userId,
        name: row.userName,
        roleCode: row.roleCode,
      },
      authMethod: 'SESSION_TOKEN',
      isDemoAuth: false,
      sessionId: row.sessionId,
      csrfToken: row.csrfToken,
      mustChangePassword: row.mustChangePassword === 1,
    };
  }
}

export class DemoHeaderAuthStrategy implements AuthenticationStrategy {
  readonly method: AuthMethod = 'DEMO_HEADER';

  authenticate(req: Request, db: Database.Database, config: AppConfig): AuthResolutionResult | null {
    const headerUser = req.header('x-demo-user-id')?.trim();
    const queryUser =
      req.method === 'GET' && typeof req.query.userId === 'string' ? req.query.userId.trim() : '';

    const userId = headerUser || queryUser;
    if (!userId) {
      return null;
    }

    if (!isDemoAuthEnabled(config)) {
      throw new HttpError(
        403,
        'Local demo header authentication (x-demo-user-id) is disabled when demo mode is off.'
      );
    }

    const actor = getActorContext(db, userId);
    return {
      actor,
      authMethod: 'DEMO_HEADER',
      isDemoAuth: true,
    };
  }
}

const defaultSessionStrategy = new SessionTokenAuthStrategy();
const defaultDemoStrategy = new DemoHeaderAuthStrategy();

export function resolveAuthenticatedActor(
  req: Request,
  db: Database.Database,
  config: AppConfig,
  strategies: AuthenticationStrategy[] = [defaultSessionStrategy, defaultDemoStrategy]
): AuthResolutionResult {
  for (const strategy of strategies) {
    const resolved = strategy.authenticate(req, db, config);
    if (resolved) {
      return resolved;
    }
  }

  if (!isDemoAuthEnabled(config)) {
    throw new HttpError(
      401,
      'Authentication required. Please sign in.'
    );
  }

  throw new HttpError(401, 'Authentication required: missing x-demo-user-id header or session.');
}

// ==========================================
// Session & Account Lifecycle Helpers
// ==========================================

export function isManagementBootstrapRequired(db: Database.Database): boolean {
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE r.code = 'MANAGEMENT' AND u.is_active = 1 AND u.password_hash IS NOT NULL`
    )
    .get() as { cnt: number };
  return Number(row.cnt || 0) === 0;
}

export function createSessionForUser(
  db: Database.Database,
  config: AppConfig,
  userId: string,
  req: Request
): { rawToken: string; csrfToken: string; sessionId: string; maxAgeMs: number } {
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(rawToken, config);
  const csrfToken = crypto.randomBytes(24).toString('base64url');
  const sessionId = `sess-${crypto.randomUUID()}`;
  const nowMs = Date.now();
  const maxAgeMs = (config.sessionTtlHours || 168) * 60 * 60 * 1000;
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + maxAgeMs).toISOString();
  const ua = (req.header('user-agent') || '').slice(0, 250);
  const ip = getClientIp(req);

  db.prepare(
    `INSERT INTO user_sessions (id, user_id, token_hash, csrf_token, created_at, last_activity_at, expires_at, user_agent, ip_address)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, userId, tokenHash, csrfToken, nowIso, nowIso, expiresIso, ua, ip);

  return { rawToken, csrfToken, sessionId, maxAgeMs };
}

export function revokeSessionById(db: Database.Database, sessionId: string): void {
  db.prepare('UPDATE user_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL').run(
    nowUtcIso(),
    sessionId
  );
}

export function revokeAllSessionsForUser(
  db: Database.Database,
  userId: string,
  exceptSessionId?: string
): number {
  const now = nowUtcIso();
  if (exceptSessionId) {
    const res = db
      .prepare(
        'UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND id != ? AND revoked_at IS NULL'
      )
      .run(now, userId, exceptSessionId);
    return res.changes;
  }
  const res = db
    .prepare('UPDATE user_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
    .run(now, userId);
  return res.changes;
}

export function authenticateWithPassword(
  db: Database.Database,
  config: AppConfig,
  identifier: string,
  password: string,
  req: Request
): {
  user: { id: string; name: string; username: string | null; email: string | null; roleCode: RoleCode; mustChangePassword: boolean };
  session: { rawToken: string; csrfToken: string; sessionId: string; maxAgeMs: number };
} {
  const ip = getClientIp(req);
  const normalized = identifier.trim().toLowerCase();
  checkLoginRateLimit(ip, normalized);

  const userRow = db
    .prepare(
      `SELECT u.id, u.name, u.username, u.email, u.password_hash as passwordHash,
              u.is_active as isActive, u.must_change_password as mustChangePassword,
              r.code as roleCode
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE lower(u.username) = ? OR lower(u.email) = ?
       LIMIT 1`
    )
    .get(normalized, normalized) as
    | {
        id: string;
        name: string;
        username: string | null;
        email: string | null;
        passwordHash: string | null;
        isActive: number;
        mustChangePassword: number;
        roleCode: RoleCode;
      }
    | undefined;

  // Constant-style verification: if user not found, still run a dummy scrypt verify to reduce timing discrepancy
  const passwordValid = userRow
    ? verifyPassword(password, userRow.passwordHash)
    : (verifyPassword(password, 'scrypt$00000000000000000000000000000000$' + '0'.repeat(128)), false);

  if (!userRow || userRow.isActive !== 1 || !passwordValid) {
    recordLoginFailure(ip, normalized);
    writeAuditLog(db, {
      actorId: userRow ? userRow.id : null,
      action: 'LOGIN_FAILED',
      entityType: 'AUTH',
      entityId: userRow ? userRow.id : normalized.slice(0, 60),
      details: { reason: !userRow ? 'unknown_account' : userRow.isActive !== 1 ? 'account_disabled' : 'invalid_password', ip },
    });
    throw new HttpError(401, 'Invalid username/email or password.');
  }

  clearLoginFailures(ip, normalized);
  const now = nowUtcIso();
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(now, userRow.id);
  const session = createSessionForUser(db, config, userRow.id, req);

  writeAuditLog(db, {
    actorId: userRow.id,
    action: 'LOGIN_SUCCESS',
    entityType: 'AUTH',
    entityId: userRow.id,
    details: { sessionId: session.sessionId, ip },
  });

  return {
    user: {
      id: userRow.id,
      name: userRow.name,
      username: userRow.username,
      email: userRow.email,
      roleCode: userRow.roleCode,
      mustChangePassword: userRow.mustChangePassword === 1,
    },
    session,
  };
}

export function changeUserPassword(
  db: Database.Database,
  actorId: string,
  currentPassword: string,
  newPassword: string,
  currentSessionId?: string
): void {
  const row = db
    .prepare('SELECT id, password_hash as passwordHash, is_active as isActive FROM users WHERE id = ?')
    .get(actorId) as { id: string; passwordHash: string | null; isActive: number } | undefined;

  if (!row || row.isActive !== 1) {
    throw new HttpError(401, 'Account not found or disabled.');
  }
  if (!verifyPassword(currentPassword, row.passwordHash)) {
    throw new HttpError(400, 'Current password is incorrect.');
  }
  if (currentPassword === newPassword) {
    throw new HttpError(400, 'New password must be different from your current password.');
  }

  const newHash = hashPassword(newPassword);
  const now = nowUtcIso();
  db.prepare(
    'UPDATE users SET password_hash = ?, must_change_password = 0, password_updated_at = ? WHERE id = ?'
  ).run(newHash, now, actorId);

  revokeAllSessionsForUser(db, actorId, currentSessionId);
  writeAuditLog(db, {
    actorId,
    action: 'PASSWORD_CHANGED',
    entityType: 'USER',
    entityId: actorId,
  });
}

export function issuePasswordResetToken(
  db: Database.Database,
  config: AppConfig,
  targetUserId: string,
  issuedByActorId: string
): { resetToken: string; expiresAt: string } {
  const target = db
    .prepare('SELECT id, is_active as isActive FROM users WHERE id = ?')
    .get(targetUserId) as { id: string; isActive: number } | undefined;
  if (!target) {
    throw new HttpError(404, `Employee ${targetUserId} not found.`);
  }

  const rawToken = crypto.randomBytes(24).toString('base64url');
  const tokenHash = hashToken(rawToken, config);
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + 30 * 60 * 1000).toISOString(); // 30 minutes

  // Invalidate any prior unused reset tokens for this user
  db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(
    nowIso,
    targetUserId
  );

  db.prepare(
    `INSERT INTO password_reset_tokens (id, user_id, token_hash, issued_by_id, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`rst-${crypto.randomUUID()}`, targetUserId, tokenHash, issuedByActorId, expiresIso, nowIso);

  db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(targetUserId);
  revokeAllSessionsForUser(db, targetUserId);

  writeAuditLog(db, {
    actorId: issuedByActorId,
    action: 'ISSUE_PASSWORD_RESET',
    entityType: 'USER',
    entityId: targetUserId,
    details: { expiresAt: expiresIso },
  });

  return { resetToken: rawToken, expiresAt: expiresIso };
}

export function completePasswordReset(
  db: Database.Database,
  config: AppConfig,
  rawToken: string,
  newPassword: string
): void {
  const tokenHash = hashToken(rawToken.trim(), config);
  const row = db
    .prepare(
      `SELECT t.id, t.user_id as userId, t.expires_at as expiresAt, t.used_at as usedAt,
              u.is_active as isActive
       FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ?`
    )
    .get(tokenHash) as
    | { id: string; userId: string; expiresAt: string; usedAt: string | null; isActive: number }
    | undefined;

  if (!row || row.usedAt || row.isActive !== 1 || Date.now() >= Date.parse(row.expiresAt)) {
    throw new HttpError(400, 'Invalid or expired password reset token.');
  }

  const newHash = hashPassword(newPassword);
  const now = nowUtcIso();

  const tx = db.transaction(() => {
    db.prepare('UPDATE password_reset_tokens SET used_at = ? WHERE id = ?').run(now, row.id);
    db.prepare(
      'UPDATE users SET password_hash = ?, must_change_password = 0, password_updated_at = ? WHERE id = ?'
    ).run(newHash, now, row.userId);
    revokeAllSessionsForUser(db, row.userId);
  });
  tx();

  writeAuditLog(db, {
    actorId: row.userId,
    action: 'COMPLETE_PASSWORD_RESET',
    entityType: 'USER',
    entityId: row.userId,
  });
}
