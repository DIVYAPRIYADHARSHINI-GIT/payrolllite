// Starts a throwaway PostgreSQL for the test run and removes it afterwards.
// Nothing is installed on the computer: the database is an npm package and its files live in .tmp/.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

export default async function setup(): Promise<() => Promise<void>> {
  const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../.tmp/test-pg');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const pg = new EmbeddedPostgres({ databaseDir: dir, port: 54340, user: 'payrolllite', password: 'payrolllite', persistent: false, onLog: () => undefined, onError: () => undefined });
  await pg.initialise();
  await pg.start();
  await pg.createDatabase('payrolllite_test');
  await pg.createDatabase('payrolllite_test2');
  await pg.createDatabase('payrolllite_test3');
  return async () => {
    await pg.stop();
  };
}
