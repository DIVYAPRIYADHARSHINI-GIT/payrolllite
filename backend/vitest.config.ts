import { defineConfig } from 'vitest/config';

// Full suite: unit tests plus API tests against a real PostgreSQL 18
// (embedded, started by tests/global-setup.ts, nothing to install on the computer).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 180_000,
  },
});
