#!/usr/bin/env node
/**
 * Apply LiveBeyond PostgreSQL migrations in the supported order.
 *
 * Usage:
 *   DATABASE_URL='postgres://...' node scripts/migrate.mjs
 *   DATABASE_URL='...' node scripts/migrate.mjs --status
 *
 * The SQL files are intentionally idempotent where the upstream project supports it.
 * The connection string is never printed.
 */
import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const here = dirname(fileURLToPath(import.meta.url));
const sqlDir = resolve(here, '../sql');
const files = ['schema.sql', 'migration_v2_us.sql', 'migration_m5_persistence.sql', 'migration_v1_user_loop.sql'];
const statusOnly = process.argv.includes('--status');

const rawConnectionString = process.env.DATABASE_URL;
if (!rawConnectionString) {
  console.error('ERROR: DATABASE_URL is required. Use the Supabase session pooler/direct connection string (or Hyperdrive/origin URL).');
  process.exit(2);
}

const ssl =
  rawConnectionString.includes('supabase.co') ||
  rawConnectionString.includes('supabase.com') ||
  process.env.PGSSL === '1'
    ? { rejectUnauthorized: false }
    : undefined;

// pg-connection-string newer versions treat sslmode=require as verify-full alias;
// when PoolConfig.ssl is explicitly supplied, remove sslmode so the ssl object wins.
let connectionString = rawConnectionString;
if (ssl) {
  try {
    const url = new URL(rawConnectionString);
    url.searchParams.delete('sslmode');
    connectionString = url.toString();
  } catch {
    // Keep non-standard connection strings untouched.
  }
}

const client = new Client({
  connectionString,
  ssl,
  connectionTimeoutMillis: 15_000,
});

async function main() {
  await client.connect();
  const who = await client.query(`select current_database() as db, current_user as user, version() as version`);
  console.log('connected:', {
    db: who.rows[0].db,
    user: who.rows[0].user,
    postgres: who.rows[0].version.split(',')[0],
  });

  const before = await client.query(`select count(*)::int as n from information_schema.tables where table_schema='public'`);
  console.log('public tables before:', before.rows[0].n);

  if (statusOnly) return;

  for (const file of files) {
    const path = resolve(sqlDir, file);
    const sql = await readFile(path, 'utf8');
    process.stdout.write(`applying ${file} ... `);
    await client.query(sql);
    console.log('OK');
  }

  const after = await client.query(`
    select
      (select count(*) from information_schema.tables where table_schema='public')::int as tables,
      (select count(*) from pg_type where typnamespace='public'::regnamespace and typtype='e')::int as enums,
      (select count(*) from pg_extension where extname in ('citext','pgcrypto'))::int as extensions
  `);
  console.log('migration complete:', after.rows[0]);

  const citext = await client.query(`select 'Case@Example.com'::citext = 'case@example.com'::citext as citext_works`);
  console.log('citext:', citext.rows[0]);

  const skipLocked = await client.query(`
    explain select id from queue_jobs
    where status='waiting' and available_at <= now()
    order by available_at limit 1 for update skip locked
  `);
  // EXPLAIN 返回的是结果集行，pg 的 CommandResult.rowCount 在不同语句下可能为 null。
  console.log('SKIP LOCKED plan available:', skipLocked.rows.length > 0);
}

main()
  .catch((err) => {
    console.error('migration failed:', err?.message ?? err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await client.end().catch(() => undefined);
  });
