import { loadConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';

const config = loadConfig();
const db = openSqliteConnection(config.databasePath);
const applied = runMigrations(db);
console.log(
  applied.length > 0
    ? `Applied migrations: ${applied.join(', ')}`
    : 'All SQLite migrations already up to date.'
);
db.close();
