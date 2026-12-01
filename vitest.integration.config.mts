import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Tests that need MongoDB. They always start their own in-memory one
 * (tests/integration/database.ts) and never read .env.local, so they cannot
 * reach a real database. Run with `npm run test:integration`.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
    // The first run may download the MongoDB program.
    hookTimeout: 300_000,
    fileParallelism: false,
  },
});
