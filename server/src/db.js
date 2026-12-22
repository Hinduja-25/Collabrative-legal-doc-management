// Knex connection to MySQL 8 (InnoDB). One shared pool for the whole server.
import path from 'node:path';
import knexFactory from 'knex';
import { config, SERVER_ROOT } from './config.js';

export function knexConfig(database = config.db.database) {
  return {
    client: 'mysql2',
    connection: {
      host: config.db.host,
      port: config.db.port,
      user: config.db.user,
      password: config.db.password,
      database,
      charset: 'utf8mb4', // Hindi (Devanagari) and other Unicode text
      timezone: 'Z',
      dateStrings: false,
      supportBigNumbers: true,
      allowPublicKeyRetrieval: config.db.allowPublicKeyRetrieval,
    },
    pool: {
      min: 0,
      max: 10,
      // Run every session in UTC, to match `timezone: 'Z'` above. Otherwise MySQL
      // fills CURRENT_TIMESTAMP defaults in the server's local zone (e.g. IST),
      // the driver reads them as UTC, and every time shows hours ahead.
      afterCreate: (conn, done) => conn.query("SET time_zone = '+00:00'", (err) => done(err, conn)),
    },
    migrations: {
      directory: path.join(SERVER_ROOT, 'db', 'migrations'),
      loadExtensions: ['.js'],
    },
  };
}

export const db = knexFactory(knexConfig());

// JSON columns come back from mysql2 already parsed; this keeps both cases safe.
export function parseJson(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value);
    } catch {
      return fallback;
    }
  }
  return value;
}
