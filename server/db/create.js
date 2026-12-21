// npm run db:create — creates the app database and the test database (utf8mb4).
import knexFactory from 'knex';
import { config } from '../src/config.js';

const names = [process.env.DB_NAME || 'legal_ws', process.env.DB_NAME_TEST || 'legal_ws_test'];

const admin = knexFactory({
  client: 'mysql2',
  connection: {
    host: config.db.host,
    port: config.db.port,
    user: config.db.user,
    password: config.db.password,
    allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
  },
});

try {
  for (const name of names) {
    if (!/^[A-Za-z0-9_]+$/.test(name)) throw new Error(`Invalid database name: ${name}`);
    await admin.raw(
      `CREATE DATABASE IF NOT EXISTS \`${name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`,
    );
    console.log(`Database ready: ${name}`);
  }
} catch (e) {
  console.error(`Could not create databases: ${e.code || e.message}`);
  console.error('Check DB_HOST, DB_PORT, DB_USER and DB_PASSWORD in .env (see README "Database setup").');
  process.exitCode = 1;
} finally {
  await admin.destroy();
}
