import { loadConfig } from '../server/config';
import { openSqliteConnection } from '../server/db/connection';
import { runMigrations } from '../server/db/migrator';
import { isDatabaseEmpty, seedDemoData } from '../server/db/seed';

const config = loadConfig();
const db = openSqliteConnection(config.databasePath);
runMigrations(db);

if (isDatabaseEmpty(db)) {
  seedDemoData(db, config);
  console.log(`Seeded initial demo data into ${config.databasePath}`);
} else {
  console.log('Database already contains data; skipping seed to preserve existing records.');
}
db.close();
