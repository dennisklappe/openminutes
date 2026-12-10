import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.js';

export type Database = ReturnType<typeof createDatabase>['db'];

export function createDatabase(connectionString: string) {
  const pool = new pg.Pool({ connectionString });
  // An idle client that loses its connection emits on the pool, and an unhandled 'error' event
  // would crash the process. The pool drops that client and opens a new one on the next query.
  pool.on('error', (error) => {
    console.error('database connection lost', error);
  });
  return { db: drizzle(pool, { schema }), pool };
}
