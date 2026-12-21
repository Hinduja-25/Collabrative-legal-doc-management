import { defineConfig } from 'vitest/config';

// Tests run against the separate test database (DB_NAME_TEST) and test storage
// folder. Files run one after another because they share that database.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    fileParallelism: false,
    testTimeout: 30000,
    hookTimeout: 60000,
    env: { NODE_ENV: 'test' },
  },
});
