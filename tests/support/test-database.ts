import 'dotenv/config';

/**
 * Resolves the isolated test database URL without hardcoding credentials.
 *
 * Priority:
 *   1. `TEST_DATABASE_URL` when explicitly set.
 *   2. `DATABASE_URL` (environment or root `.env`) with the database name
 *      suffixed with `_test`, so tests never touch the development database
 *      and no password is committed to the repository.
 *   3. A credential-less local placeholder (supply TEST_DATABASE_URL to run).
 */
export function resolveTestDatabaseUrl(): string {
  if (process.env.TEST_DATABASE_URL) return process.env.TEST_DATABASE_URL;
  const base = process.env.DATABASE_URL;
  if (base) {
    try {
      const url = new URL(base);
      const dbName = url.pathname.replace(/^\//, '');
      if (dbName && !dbName.endsWith('_test')) {
        url.pathname = `/${dbName}_test`;
      }
      return url.toString();
    } catch {
      // Malformed DATABASE_URL — fall through to the credential-less default.
    }
  }
  return 'postgresql://krikbuzz@127.0.0.1:5433/krikbuzz_live_test?schema=public';
}

export const TEST_DATABASE_URL = resolveTestDatabaseUrl();
