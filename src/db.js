// db.js — the read-only substrate connection.
//
// Two backends: SQLite/D1 files via sql.js (wasm, no native build) and Postgres
// via the optional `pg` driver. Both are held to one rule the GOVENANT audit
// instrument treats as non-negotiable: SELECT only. Ground truth is read; the
// tool never writes, never "fixes" what it finds.
//
// Safety, in depth:
//   1. Every SQL string is parsed by assertReadOnly() before it runs.
//   2. sql.js loads a COPY of the file bytes into memory — it physically cannot
//      write back to the user's database file.
//   3. Postgres runs inside a `BEGIN TRANSACTION READ ONLY` that is always
//      rolled back, so even a driver-level surprise cannot mutate.

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// SELECT-only enforcement (adversarially minded; see selftest)
// ---------------------------------------------------------------------------

const FORBIDDEN = [
  'insert', 'update', 'delete', 'drop', 'alter', 'create', 'replace',
  'truncate', 'attach', 'detach', 'vacuum', 'reindex', 'grant', 'revoke',
  'merge', 'call', 'copy', 'commit', 'rollback', 'savepoint',
];

/** Strip -- line comments and /* *\/ block comments so keywords can't hide. */
function stripComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ');
}

/**
 * Throw unless `sql` is a single read-only statement. This is defense in depth:
 * the battery is fixed internal SQL, but we treat every string as hostile.
 */
export function assertReadOnly(sql) {
  const bare = stripComments(sql).trim().replace(/;+\s*$/, '');
  if (!bare) throw new Error('empty SQL');
  if (bare.includes(';')) {
    throw new Error('multiple statements are not allowed (read-only audit)');
  }
  if (!/^(select|with)\b/i.test(bare)) {
    throw new Error(`only SELECT/WITH queries are permitted; got: ${bare.slice(0, 40)}…`);
  }
  const lowered = bare.toLowerCase();
  for (const kw of FORBIDDEN) {
    if (new RegExp(`\\b${kw}\\b`).test(lowered)) {
      throw new Error(`forbidden keyword "${kw}" in a read-only audit query`);
    }
  }
  // `with ... as (... )` is fine, but a data-modifying CTE (WITH x AS (DELETE…))
  // is caught by the keyword scan above.
  return bare;
}

// ---------------------------------------------------------------------------
// SQLite / D1 backend (sql.js)
// ---------------------------------------------------------------------------

let SQL; // memoized wasm module

async function loadSqlJs() {
  if (SQL) return SQL;
  const initSqlJs = (await import('sql.js')).default;
  const wasmPath = require.resolve('sql.js/dist/sql-wasm.wasm');
  SQL = await initSqlJs({ locateFile: () => wasmPath });
  return SQL;
}

class SqliteDb {
  constructor(database) {
    this.dialect = 'sqlite';
    this._db = database;
  }
  all(sql, params = []) {
    assertReadOnly(sql);
    const stmt = this._db.prepare(sql);
    try {
      if (params.length) stmt.bind(params);
      const rows = [];
      while (stmt.step()) rows.push(stmt.getAsObject());
      return rows;
    } finally {
      stmt.free();
    }
  }
  close() { this._db.close(); }
}

/** Open a SQLite/D1 file (read into memory — original is never touched). */
export async function openSqliteFile(filePath) {
  const sqljs = await loadSqlJs();
  const bytes = readFileSync(filePath);
  return new SqliteDb(new sqljs.Database(bytes));
}

/** Build an in-memory SQLite DB from SQL text (used by --demo). */
export async function openSqliteMemory(setupSqlStatements = []) {
  const sqljs = await loadSqlJs();
  const db = new sqljs.Database();
  for (const sql of setupSqlStatements) db.run(sql); // trusted, internal only
  return new SqliteDb(db);
}

// ---------------------------------------------------------------------------
// Postgres backend (optional dependency)
// ---------------------------------------------------------------------------

class PostgresDb {
  constructor(client) {
    this.dialect = 'postgres';
    this._client = client;
  }
  async all(sql, params = []) {
    assertReadOnly(sql);
    // ? placeholders -> $1,$2… for pg
    let i = 0;
    const pgSql = sql.replace(/\?/g, () => `$${++i}`);
    const res = await this._client.query(pgSql, params);
    return res.rows;
  }
  async close() {
    try { await this._client.query('ROLLBACK'); } catch { /* ignore */ }
    await this._client.end();
  }
}

/** Open a Postgres connection pinned to a read-only transaction. */
export async function openPostgres(connectionString) {
  let pg;
  try {
    pg = (await import('pg')).default;
  } catch {
    throw new Error(
      'Postgres support needs the optional "pg" package. Install it: npm i pg',
    );
  }
  const client = new pg.Client({ connectionString });
  await client.connect();
  // The lock: nothing in this session can write, enforced by Postgres itself.
  await client.query('BEGIN TRANSACTION READ ONLY');
  return new PostgresDb(client);
}
