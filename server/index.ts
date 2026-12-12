import { loadConfig, validateConfig } from './config';
import { openSqliteConnection } from './db/connection';
import { runMigrations } from './db/migrator';
import { isDatabaseEmpty, seedDemoData } from './db/seed';
import { createExpressApp } from './app';
import { isDemoAuthEnabled } from './services/authService';
import { startLocalScheduler } from './services/schedulerService';

const config = loadConfig();
validateConfig(config);

const db = openSqliteConnection(config.databasePath);

const newlyApplied = runMigrations(db);
if (newlyApplied.length > 0) {
  console.log(`Applied SQLite migrations: ${newlyApplied.join(', ')}`);
}
if (isDatabaseEmpty(db)) {
  seedDemoData(db, config);
  console.log(`Initialized & seeded demo SQLite database at ${config.databasePath}`);
} else {
  console.log(`Loaded existing SQLite database at ${config.databasePath}`);
}

const stopScheduler =
  config.schedulerEnabled !== false ? startLocalScheduler(db, 60_000) : () => {};
const app = createExpressApp(db, config);

const server = app.listen(config.port, () => {
  const authLabel = isDemoAuthEnabled(config)
    ? 'LOCAL DEMO HEADER (x-demo-user-id) — NOT for untrusted production'
    : 'SESSION_TOKEN_REQUIRED (demo header disabled)';
  console.log(`MORII Operations API running on port ${config.port} (NODE_ENV=${config.nodeEnv}, TZ=${config.timezone})`);
  console.log(`Auth boundary: ${authLabel}`);
});

let shuttingDown = false;
function gracefulShutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`Received ${signal}; shutting down MORII Operations gracefully...`);
  stopScheduler();

  const forceTimer = setTimeout(() => {
    console.warn('Shutdown timeout reached; forcing exit.');
    try {
      db.close();
    } catch {
      // ignore
    }
    process.exit(1);
  }, 5000);
  forceTimer.unref();

  server.close(() => {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.close();
    } catch {
      // ignore
    }
    clearTimeout(forceTimer);
    process.exit(0);
  });
}

process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
