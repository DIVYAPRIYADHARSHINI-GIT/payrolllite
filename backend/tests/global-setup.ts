// Starts a throwaway PostgreSQL for the test run and removes it afterwards.
// Nothing is installed on the computer: the database is an npm package and its files live in .tmp/.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    /** The password of the throwaway test database. Made for one test run and never written down. */
    testDbPassword: string;
  }
}

export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.tmp/test-pg');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const password = randomBytes(18).toString('base64url');
  const pg = new EmbeddedPostgres({ databaseDir: dir, port: 54340, user: 'payrolllite', password, persistent: false, onLog: () => undefined, onError: () => undefined });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('payrolllite_test');
  await pg.createDatabase('payrolllite_test2');
  await pg.createDatabase('payrolllite_test3');
  project.provide('testDbPassword', password);
  return async () => {
    await pg.stop();
  };
}
