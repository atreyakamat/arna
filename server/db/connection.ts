import fs from 'fs';
import path from 'path';
import Database from 'better-sqlite3';

export function openSqliteConnection(databasePath: string): Database.Database {
  if (databasePath !== ':memory:') {
    const dir = path.dirname(databasePath);
    fs.mkdirSync(dir, { recursive: true });
  }
  const db = new Database(databasePath);
  db.pragma('busy_timeout = 10000');
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  return db;
}
