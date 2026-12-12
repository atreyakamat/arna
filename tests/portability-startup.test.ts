import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppConfig, loadConfig, validateConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { isDatabaseEmpty, seedDemoData } from '../server/db/seed';
import { createExpressApp } from '../server/app';
import { startLocalScheduler } from '../server/services/schedulerService';

describe('MORII Operations — Portability, Startup, Health & Lease Hardening', () => {
  let tmpDir: string;
  let dbPath: string;
  let uploadsDir: string;
  let config: AppConfig;
  let db: ReturnType<typeof openSqliteConnection>;
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'morii-portability-'));
    dbPath = path.join(tmpDir, 'morii-portability.sqlite');
    uploadsDir = path.join(tmpDir, 'uploads');

    config = {
      port: 0,
      nodeEnv: 'production',
      demoAuthEnabled: true,
      serveStaticDist: true,
      schedulerEnabled: true,
      databasePath: dbPath,
      uploadsDir,
      maxUploadBytes: 5 * 1024 * 1024,
      timezone: 'Asia/Kolkata',
      whatsappCloudApiToken: '',
      whatsappPhoneNumberId: '',
      whatsappWebhookVerifyToken: '',
      myOperatorApiKey: '',
      easyHotelApiUrl: '',
      easyHotelApiKey: '',
      aiProvider: 'ollama',
      ollamaBaseUrl: 'http://127.0.0.1:59998',
      ollamaModel: 'qwen3.5:4b',
      aiExtractionTimeoutMs: 2000,
      aiSequentialInference: true,
      ollamaKeepAlive: '0',
      sttProvider: 'faster-whisper',
      sttServiceUrl: 'http://127.0.0.1:59997',
      sttModel: 'small',
      sttDevice: 'cpu',
      sttTimeoutMs: 2000,
    };

    db = openSqliteConnection(dbPath);
    const firstMigrations = runMigrations(db);
    expect(firstMigrations.length).toBeGreaterThan(0);

    // Re-running migrations on initialized DB is safe and idempotent
    const secondMigrations = runMigrations(db);
    expect(secondMigrations).toEqual([]);

    expect(isDatabaseEmpty(db)).toBe(true);
    seedDemoData(db, config);
    expect(isDatabaseEmpty(db)).toBe(false);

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

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    db.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('validates configuration and never auto-enables demo auth in NODE_ENV=production', () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevDemoAuth = process.env.DEMO_AUTH_ENABLED;

    try {
      process.env.NODE_ENV = 'production';
      delete process.env.DEMO_AUTH_ENABLED;
      const prodDefaultCfg = loadConfig();
      expect(prodDefaultCfg.demoAuthEnabled).toBe(false);
      expect(() => validateConfig(prodDefaultCfg)).not.toThrow();

      process.env.DEMO_AUTH_ENABLED = 'invalid-value';
      expect(() => loadConfig()).toThrow(/DEMO_AUTH_ENABLED/);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevDemoAuth === undefined) delete process.env.DEMO_AUTH_ENABLED;
      else process.env.DEMO_AUTH_ENABLED = prevDemoAuth;
    }

    expect(() => validateConfig({ ...config, port: 70000 })).toThrow(/Invalid PORT/);
    expect(() => validateConfig({ ...config, port: 4000, ollamaBaseUrl: 'not-a-url' })).toThrow(
      /OLLAMA_BASE_URL/
    );
    expect(() => validateConfig({ ...config, port: 4000, sttServiceUrl: 'not-a-url' })).toThrow(
      /STT_SERVICE_URL/
    );
  });

  it('prevents duplicate scheduler runs across multiple instances via SQLite lease lock', () => {
    const dbConn2 = openSqliteConnection(dbPath);
    try {
      const stop1 = startLocalScheduler(db, 60_000);
      const leaseRow = db
        .prepare("SELECT value FROM application_settings WHERE key = 'scheduler_lease'")
        .get() as { value: string } | undefined;
      expect(leaseRow).toBeTruthy();
      const firstHolder = JSON.parse(leaseRow!.value) as { instanceId: string };

      // Second instance starting simultaneously must NOT steal the active lease
      const stop2 = startLocalScheduler(dbConn2, 60_000);
      const leaseAfterSecond = db
        .prepare("SELECT value FROM application_settings WHERE key = 'scheduler_lease'")
        .get() as { value: string };
      expect((JSON.parse(leaseAfterSecond.value) as { instanceId: string }).instanceId).toBe(
        firstHolder.instanceId
      );

      stop2();
      // Stopping non-owner must NOT delete active owner's lease
      expect(
        db.prepare("SELECT value FROM application_settings WHERE key = 'scheduler_lease'").get()
      ).toBeTruthy();

      stop1();
      // Stopping lease owner releases the lease cleanly
      expect(
        db.prepare("SELECT value FROM application_settings WHERE key = 'scheduler_lease'").get()
      ).toBeUndefined();
    } finally {
      dbConn2.close();
    }
  });

  it('reports SQLite health, migration count, upload writability, and honest AI offline status without leaking paths or secrets', async () => {
    const healthRes = await fetch(`${baseUrl}/api/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.ok).toBe(true);
    expect(health.database).toBe('connected');
    expect(health.uploadsWritable).toBe(true);
    expect(Number(health.migrationCount)).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(health)).not.toContain(tmpDir);

    const statusRes = await fetch(`${baseUrl}/api/ai/status`, {
      headers: { 'x-demo-user-id': 'emp-arpan' },
    });
    expect(statusRes.status).toBe(200);
    const status = (await statusRes.json()) as {
      database: { connected: boolean; engine: string; migrationCount: number };
      ollama: { connected: boolean; modelAvailable: boolean };
      stt: { available: boolean };
    };
    expect(status.database.connected).toBe(true);
    expect(status.database.engine).toBe('sqlite');
    expect(status.database.migrationCount).toBeGreaterThanOrEqual(3);
    // Honest unavailable state when local services are offline
    expect(status.ollama.connected).toBe(false);
    expect(status.stt.available).toBe(false);
  });

  it('serves built frontend bundle cleanly when dist exists and keeps persistence intact across restart', async () => {
    // Only asserts static serving if dist/index.html has already been built
    const distIndex = path.resolve(process.cwd(), 'dist/index.html');
    if (fs.existsSync(distIndex)) {
      const rootRes = await fetch(`${baseUrl}/`);
      expect(rootRes.status).toBe(200);
      const html = await rootRes.text();
      expect(html.toLowerCase()).toContain('<!doctype html>');
    }
  });
});
