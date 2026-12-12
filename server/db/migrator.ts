import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';
import { nowUtcIso } from '../utils/time';

export function runMigrations(db: Database.Database, migrationsDir?: string): string[] {
  const dir = migrationsDir || path.resolve(process.cwd(), 'server/db/migrations');
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];

  // Serialize migration check + execution with BEGIN IMMEDIATE so concurrent container starts do not collide
  const serializedMigrate = db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version TEXT PRIMARY KEY,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = db.prepare('SELECT version FROM schema_migrations').all() as { version: string }[];
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), 'utf8');
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        file,
        nowUtcIso()
      );
      newlyApplied.push(file);
    }
  });
  serializedMigrate.immediate();

  return newlyApplied;
}
