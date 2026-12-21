// npm run db:migrate — applies the Knex migrations in db/migrations.
import { db } from '../src/db.js';
import { config } from '../src/config.js';

try {
  const [, applied] = await db.migrate.latest();
  console.log(
    applied.length
      ? `Applied ${applied.length} migration(s) to ${config.db.database}`
      : `Database ${config.db.database} is already up to date`,
  );
} catch (e) {
  console.error(`Migration failed: ${e.code || e.message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
