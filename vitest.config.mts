import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Unit tests: no database, no network, no keys. The database checks are
 * `npm run verify:db:local`, and the browser tests `npm run test:e2e`.
 */
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    // next-auth imports "next/server" without an extension, which plain Node
    // refuses. Processing it here resolves the import the way Next.js does.
    server: { deps: { inline: [/next-auth/] } },
  },
});
