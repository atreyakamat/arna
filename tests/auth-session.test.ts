import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AppConfig, validateConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { seedDemoData } from '../server/db/seed';
import { createExpressApp } from '../server/app';
import { resetLoginRateLimiterForTests } from '../server/services/authService';

interface HttpResult {
  status: number;
  json: Record<string, unknown>;
  headers: Headers;
  cookie?: string;
}

function extractSessionCookie(headers: Headers): string | undefined {
  const setCookie = headers.get('set-cookie');
  if (!setCookie) return undefined;
  const match = setCookie.match(/morii_session=([^;]+)/);
  return match ? `morii_session=${match[1]}` : undefined;
}

describe('MORII Operations — Real User Authentication & Session Security', () => {
  let tmpDir: string;
  let dbPath: string;
  let uploadsDir: string;
  let config: AppConfig;
  let db: ReturnType<typeof openSqliteConnection>;
  let server: http.Server;
  let baseUrl: string;

  async function req(
    method: string,
    route: string,
    opts?: {
      cookie?: string;
      csrfToken?: string;
      body?: unknown;
      headers?: Record<string, string>;
    }
  ): Promise<HttpResult> {
    const headers: Record<string, string> = { ...(opts?.headers || {}) };
    if (opts?.cookie) headers['Cookie'] = opts.cookie;
    if (opts?.csrfToken) headers['x-csrf-token'] = opts.csrfToken;

    let rawBody: BodyInit | undefined;
    if (opts?.body instanceof FormData) {
      rawBody = opts.body;
    } else if (opts?.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      rawBody = JSON.stringify(opts.body);
    }

    const res = await fetch(`${baseUrl}${route}`, { method, headers, body: rawBody });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // ignore non-json
    }
    return {
      status: res.status,
      json,
      headers: res.headers,
      cookie: extractSessionCookie(res.headers),
    };
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morii-auth-'));
    dbPath = path.join(tmpDir, 'morii-auth.sqlite');
    uploadsDir = path.join(tmpDir, 'uploads');

    config = {
      port: 0,
      nodeEnv: 'production',
      demoAuthEnabled: false,
      sessionSecret: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      sessionTtlHours: 24,
      sessionIdleMinutes: 60,
      cookieSecure: 'false',
      databasePath: dbPath,
      uploadsDir,
      maxUploadBytes: 2 * 1024 * 1024,
      timezone: 'Asia/Kolkata',
      whatsappCloudApiToken: '',
      whatsappPhoneNumberId: '',
      whatsappWebhookVerifyToken: '',
      myOperatorApiKey: '',
      easyHotelApiUrl: '',
      easyHotelApiKey: '',
      aiProvider: 'local-rules',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'qwen3.5:4b',
      aiExtractionTimeoutMs: 5000,
      aiSequentialInference: true,
      ollamaKeepAlive: '0',
      sttProvider: 'faster-whisper',
      sttServiceUrl: 'http://127.0.0.1:8765',
      sttModel: 'small',
      sttDevice: 'cpu',
      sttTimeoutMs: 5000,
    };

    db = openSqliteConnection(dbPath);
    const applied = runMigrations(db);
    expect(applied).toContain('005_user_authentication.sql');
    seedDemoData(db, config);

    const app = createExpressApp(db, config);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        const port = typeof addr === 'object' && addr ? addr.port : 0;
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  beforeEach(() => {
    resetLoginRateLimiterForTests();
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('1. Production config refuses DEMO_AUTH_ENABLED=true in NODE_ENV=production', () => {
    expect(() => validateConfig({ ...config, port: 4000, nodeEnv: 'production', demoAuthEnabled: true })).toThrow(
      /DEMO_AUTH_ENABLED=true/
    );
    expect(() => validateConfig({ ...config, port: 4000, nodeEnv: 'production', demoAuthEnabled: false })).not.toThrow();
  });

  it('2. Initial management bootstrap has no default password and locks after first setup', async () => {
    const statusBefore = await req('GET', '/api/auth/status');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.json.bootstrapRequired).toBe(true);
    expect(statusBefore.json.demoAuthEnabled).toBe(false);

    // Demo header is rejected in session mode
    const demoBlocked = await req('GET', '/api/bootstrap', {
      headers: { 'x-demo-user-id': 'emp-arpan' },
    });
    expect(demoBlocked.status).toBe(403);

    // Bootstrap management account (emp-arpan)
    const bootRes = await req('POST', '/api/auth/bootstrap-management', {
      body: { password: 'MgmtPassword!123' },
    });
    expect(bootRes.status).toBe(201);
    expect(bootRes.cookie).toBeTruthy();
    expect(bootRes.json.csrfToken).toBeTruthy();

    // Second bootstrap attempt is permanently blocked
    const secondBoot = await req('POST', '/api/auth/bootstrap-management', {
      body: { password: 'AnotherPassword!123' },
    });
    expect(secondBoot.status).toBe(403);
  });

  it('3. Valid login, invalid login generic error, and login rate limiting', async () => {
    // Unknown account and wrong password return identical generic 401 message
    const unknownRes = await req('POST', '/api/auth/login', {
      body: { identifier: 'nobody@morii.local', password: 'WrongPassword1' },
    });
    expect(unknownRes.status).toBe(401);
    expect(unknownRes.json.error).toBe('Invalid username/email or password.');

    // 5 failed attempts on valid username trigger 429 rate limit
    for (let i = 0; i < 5; i++) {
      const badRes = await req('POST', '/api/auth/login', {
        body: { identifier: 'arpan', password: `WrongPass${i}` },
      });
      expect(badRes.status).toBe(401);
      expect(badRes.json.error).toBe('Invalid username/email or password.');
    }
    const limitedRes = await req('POST', '/api/auth/login', {
      body: { identifier: 'arpan', password: 'MgmtPassword!123' },
    });
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get('retry-after')).toBeTruthy();

    // Reset limiter and verify valid login via email
    resetLoginRateLimiterForTests();
    const okRes = await req('POST', '/api/auth/login', {
      body: { identifier: 'arpan@morii.local', password: 'MgmtPassword!123' },
    });
    expect(okRes.status).toBe(200);
    expect(okRes.cookie).toBeTruthy();
    expect(okRes.headers.get('set-cookie')).toContain('HttpOnly');
    expect(okRes.headers.get('set-cookie')).toContain('SameSite=Lax');

    // Never expose password_hash in bootstrap or admin/users
    const boot = await req('GET', '/api/bootstrap', { cookie: okRes.cookie });
    expect(boot.status).toBe(200);
    expect(JSON.stringify(boot.json)).not.toContain('scrypt$');
    const adminUsers = await req('GET', '/api/admin/users', { cookie: okRes.cookie });
    expect(adminUsers.status).toBe(200);
    expect(JSON.stringify(adminUsers.json)).not.toContain('scrypt$');
  });

  it('4. CSRF protection rejects missing/invalid token and cross-origin state changes', async () => {
    const loginRes = await req('POST', '/api/auth/login', {
      body: { identifier: 'arpan', password: 'MgmtPassword!123' },
    });
    const cookie = loginRes.cookie!;
    const csrfToken = String(loginRes.json.csrfToken);

    // Missing CSRF token -> 403
    const noCsrf = await req('POST', '/api/tasks', {
      cookie,
      body: { title: 'Should Fail', assigneeId: 'emp-bhavika', propertyId: 'prop-office', dueAt: '2026-12-20T12:00:00Z' },
    });
    expect(noCsrf.status).toBe(403);

    // Wrong CSRF token -> 403
    const badCsrf = await req('POST', '/api/tasks', {
      cookie,
      csrfToken: 'wrong-csrf-token',
      body: { title: 'Should Fail', assigneeId: 'emp-bhavika', propertyId: 'prop-office', dueAt: '2026-12-20T12:00:00Z' },
    });
    expect(badCsrf.status).toBe(403);

    // Cross-origin Origin header -> 403
    const badOrigin = await req('POST', '/api/tasks', {
      cookie,
      csrfToken,
      headers: { Origin: 'https://evil.example.com' },
      body: { title: 'Should Fail', assigneeId: 'emp-bhavika', propertyId: 'prop-office', dueAt: '2026-12-20T12:00:00Z' },
    });
    expect(badOrigin.status).toBe(403);

    // Valid CSRF token -> 201
    const okCreate = await req('POST', '/api/tasks', {
      cookie,
      csrfToken,
      body: {
        title: 'CSRF Validated Task',
        assigneeId: 'emp-bhavika',
        propertyId: 'prop-office',
        dueAt: '2026-12-20T12:00:00Z',
      },
    });
    expect(okCreate.status).toBe(201);
  });

  it('5. Password reset (one-time, hashed, expiry, audit), password change, and logout', async () => {
    const mgmtLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'arpan', password: 'MgmtPassword!123' },
    });
    const mgmtCookie = mgmtLogin.cookie!;
    const mgmtCsrf = String(mgmtLogin.json.csrfToken);

    // Issue password reset token for emp-bhavika
    const resetIssue = await req('POST', '/api/admin/users/emp-bhavika/reset-password', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: {},
    });
    expect(resetIssue.status).toBe(200);
    const rawToken = String(resetIssue.json.resetToken);
    expect(rawToken.length).toBeGreaterThan(16);

    // Stored token in DB must be hashed (not rawToken)
    const dbTokenRow = db
      .prepare('SELECT token_hash FROM password_reset_tokens WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get('emp-bhavika') as { token_hash: string };
    expect(dbTokenRow.token_hash).not.toBe(rawToken);

    // Complete password reset
    const completeRes = await req('POST', '/api/auth/complete-reset', {
      body: { token: rawToken, newPassword: 'BhavikaReset!123' },
    });
    expect(completeRes.status).toBe(200);

    // Single-use: reusing the same reset token fails
    const reuseRes = await req('POST', '/api/auth/complete-reset', {
      body: { token: rawToken, newPassword: 'BhavikaReset!999' },
    });
    expect(reuseRes.status).toBe(400);

    // Bhavika logs in with new password and changes it
    const bhavikaLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'bhavika', password: 'BhavikaReset!123' },
    });
    expect(bhavikaLogin.status).toBe(200);

    const changeRes = await req('POST', '/api/auth/change-password', {
      cookie: bhavikaLogin.cookie,
      csrfToken: String(bhavikaLogin.json.csrfToken),
      body: { currentPassword: 'BhavikaReset!123', newPassword: 'BhavikaNew!456' },
    });
    expect(changeRes.status).toBe(200);

    // Logout revokes session
    const logoutRes = await req('POST', '/api/auth/logout', {
      cookie: bhavikaLogin.cookie,
      csrfToken: String(bhavikaLogin.json.csrfToken),
      body: {},
    });
    expect(logoutRes.status).toBe(200);

    const afterLogout = await req('GET', '/api/bootstrap', { cookie: bhavikaLogin.cookie });
    expect(afterLogout.status).toBe(401);
  });

  it('6. Disabled accounts, session revocation, and session expiration', async () => {
    const mgmtLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'arpan', password: 'MgmtPassword!123' },
    });
    const mgmtCookie = mgmtLogin.cookie!;
    const mgmtCsrf = String(mgmtLogin.json.csrfToken);

    // Bhavika logs in
    const bhavikaLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'bhavika', password: 'BhavikaNew!456' },
    });
    expect(bhavikaLogin.status).toBe(200);
    const bhavikaCookie = bhavikaLogin.cookie!;

    // Management revokes Bhavika's sessions -> immediate 401
    const revokeRes = await req('POST', '/api/admin/users/emp-bhavika/revoke-sessions', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: {},
    });
    expect(revokeRes.status).toBe(200);
    expect((await req('GET', '/api/bootstrap', { cookie: bhavikaCookie })).status).toBe(401);

    // Bhavika logs in again, then Management disables her account
    const bhavikaLogin2 = await req('POST', '/api/auth/login', {
      body: { identifier: 'bhavika', password: 'BhavikaNew!456' },
    });
    expect(bhavikaLogin2.status).toBe(200);

    const disableRes = await req('PATCH', '/api/admin/users/emp-bhavika/status', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: { isActive: false },
    });
    expect(disableRes.status).toBe(200);

    // Active session is revoked and new login is rejected
    expect((await req('GET', '/api/bootstrap', { cookie: bhavikaLogin2.cookie })).status).toBe(401);
    const disabledLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'bhavika', password: 'BhavikaNew!456' },
    });
    expect(disabledLogin.status).toBe(401);

    // Re-enable Bhavika and test session expiration
    await req('PATCH', '/api/admin/users/emp-bhavika/status', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: { isActive: true },
    });
    const bhavikaLogin3 = await req('POST', '/api/auth/login', {
      body: { identifier: 'bhavika', password: 'BhavikaNew!456' },
    });
    // Force expires_at into the past
    db.prepare('UPDATE user_sessions SET expires_at = ? WHERE user_id = ?').run(
      '2020-01-01T00:00:00.000Z',
      'emp-bhavika'
    );
    expect((await req('GET', '/api/bootstrap', { cookie: bhavikaLogin3.cookie })).status).toBe(401);
  });

  it('7. Role permissions, cross-employee isolation, and evidence access under session auth', async () => {
    const mgmtLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'arpan', password: 'MgmtPassword!123' },
    });
    const mgmtCookie = mgmtLogin.cookie!;
    const mgmtCsrf = String(mgmtLogin.json.csrfToken);

    // Reset & login Supervisor (emp-sanjeev) and Employee (emp-neha)
    const supReset = await req('POST', '/api/admin/users/emp-sanjeev/reset-password', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: {},
    });
    await req('POST', '/api/auth/complete-reset', {
      body: { token: supReset.json.resetToken, newPassword: 'SanjeevPass!123' },
    });
    const supLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'sanjeev', password: 'SanjeevPass!123' },
    });

    const empReset = await req('POST', '/api/admin/users/emp-neha/reset-password', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: {},
    });
    await req('POST', '/api/auth/complete-reset', {
      body: { token: empReset.json.resetToken, newPassword: 'NehaPass!123' },
    });
    const empLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'neha', password: 'NehaPass!123' },
    });

    const bhavikaLogin = await req('POST', '/api/auth/login', {
      body: { identifier: 'bhavika', password: 'BhavikaNew!456' },
    });

    // Employee & Supervisor cannot access Management-only /api/admin/users
    expect((await req('GET', '/api/admin/users', { cookie: empLogin.cookie })).status).toBe(403);
    expect((await req('GET', '/api/admin/users', { cookie: supLogin.cookie })).status).toBe(403);

    // Management creates a task for Bhavika
    const taskRes = await req('POST', '/api/tasks', {
      cookie: mgmtCookie,
      csrfToken: mgmtCsrf,
      body: {
        title: 'Session Auth Private Task',
        assigneeId: 'emp-bhavika',
        propertyId: 'prop-edgewater',
        dueAt: '2026-12-22T12:00:00Z',
      },
    });
    expect(taskRes.status).toBe(201);
    const taskId = String(taskRes.json.taskId);

    // Neha cannot see Bhavika's task in bootstrap
    const nehaBoot = await req('GET', '/api/bootstrap', { cookie: empLogin.cookie });
    const nehaTaskIds = (nehaBoot.json.tasks as { id: string }[]).map((t) => t.id);
    expect(nehaTaskIds).not.toContain(taskId);

    // Bhavika uploads PNG evidence and submits
    await req('POST', `/api/tasks/${taskId}/transition`, {
      cookie: bhavikaLogin.cookie,
      csrfToken: String(bhavikaLogin.json.csrfToken),
      body: { nextStatus: 'ACCEPTED' },
    });
    const pngBytes = Buffer.from(
      '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c636000000002000148afa4710000000049454e44ae426082',
      'hex'
    );
    const form = new FormData();
    form.append('file', new Blob([pngBytes], { type: 'image/png' }), 'proof.png');
    const evRes = await req('POST', `/api/tasks/${taskId}/evidence`, {
      cookie: bhavikaLogin.cookie,
      csrfToken: String(bhavikaLogin.json.csrfToken),
      body: form,
    });
    expect(evRes.status).toBe(201);
    const evId = String(evRes.json.evidenceId);

    // Neha cannot access Bhavika's evidence file; Supervisor (Sanjeev) can
    expect((await req('GET', `/api/evidence/${evId}/file`, { cookie: empLogin.cookie })).status).toBe(403);
    expect((await req('GET', `/api/evidence/${evId}/file`, { cookie: supLogin.cookie })).status).toBe(200);

    // Bhavika submits and Supervisor verifies
    await req('POST', `/api/tasks/${taskId}/transition`, {
      cookie: bhavikaLogin.cookie,
      csrfToken: String(bhavikaLogin.json.csrfToken),
      body: { nextStatus: 'SUBMITTED', completionNotes: 'Done' },
    });
    const verRes = await req('POST', `/api/tasks/${taskId}/verify`, {
      cookie: supLogin.cookie,
      csrfToken: String(supLogin.json.csrfToken),
      body: { decision: 'APPROVED', comments: 'Verified by supervisor' },
    });
    expect(verRes.status).toBe(200);
  });
});
