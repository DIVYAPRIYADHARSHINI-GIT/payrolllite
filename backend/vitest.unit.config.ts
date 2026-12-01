import { defineConfig } from 'vitest/config';

// Unit tests only: pure functions, no database, finishes in about a second.
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    testTimeout: 10_000,
  },
});
