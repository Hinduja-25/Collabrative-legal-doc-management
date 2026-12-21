// npm run seed — RESET: wipes the database and file store, then loads the
// starting users, permissions and documents from sample_data/.
// Run it before each test scenario to start from a known state.
import { db } from '../src/db.js';
import { config } from '../src/config.js';
import { resetAndSeed, TEST_PASSWORDS } from '../src/seed/seed.js';

try {
  await resetAndSeed(db, { log: (m) => console.log(`  ${m}`) });
  console.log(`\nDatabase "${config.db.database}" reset to the starting state.`);
  console.log('Test logins (local only):');
  const emails = {
    'A-PARTNER': 'maya@mehtarao.example', 'A-EDITOR-1': 'arjun@mehtarao.example',
    'A-EDITOR-2': 'nisha@mehtarao.example', 'A-REVIEWER': 'kabir@reviewer.example',
    'B-MEMBER': 'leena@iyermenon.example',
  };
  for (const [ref, pw] of Object.entries(TEST_PASSWORDS)) console.log(`  ${emails[ref].padEnd(26)} ${pw}`);
} catch (e) {
  console.error(`Seed failed: ${e.code || ''} ${e.message}`);
  process.exitCode = 1;
} finally {
  await db.destroy();
}
