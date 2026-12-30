#!/usr/bin/env node
/**
 * Provision Cloudflare resources for livebeyond-api.
 * Reads secrets only from environment variables; never prints them.
 *
 * Required:
 *   CLOUDFLARE_API_TOKEN
 *   CLOUDFLARE_ACCOUNT_ID
 *   CLOUDFLARE_ZONE_ID
 *   DATABASE_URL
 */
import fs from 'node:fs';
import path from 'node:path';

const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const zoneId = process.env.CLOUDFLARE_ZONE_ID;
const token = process.env.CLOUDFLARE_API_TOKEN;
const databaseUrl = process.env.DATABASE_URL;
const hyperdriveName = process.env.HYPERDRIVE_NAME || 'livebeyond-pg';

if (!token || !accountId || !zoneId || !databaseUrl) {
  console.error('Missing required environment variables.');
  process.exit(2);
}

const api = 'https://api.cloudflare.com/client/v4';

async function cfJson(method, urlPath, body) {
  const res = await fetch(`${api}${urlPath}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let json = null;
  const text = await res.text();
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text };
  }
  if (!res.ok || json?.success === false) {
    const err = new Error(`${method} ${urlPath} -> HTTP ${res.status}: ${JSON.stringify(json?.errors ?? json)}`);
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json.result;
}

function parseOrigin(connectionString) {
  const u = new URL(connectionString);
  if (!u.hostname || !u.username || !u.password || !u.pathname || u.pathname === '/') {
    throw new Error('DATABASE_URL must be a full PostgreSQL URI with user, password, host, port and database.');
  }
  return {
    scheme: 'postgres',
    host: u.hostname,
    port: Number(u.port || 5432),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
    user: decodeURIComponent(u.username),
    password: u.password,
  };
}

async function backupDns() {
  const records = await cfJson('GET', `/zones/${zoneId}/dns_records?per_page=100`);
  const dir = '/root/.openclaw/workspace/cf-deploy/backups';
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `dns-records-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ exported_at: new Date().toISOString(), zone_id: zoneId, records }, null, 2), { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { file, count: records.length, names: records.map((r) => `${r.type} ${r.name}`) };
}

async function ensureHyperdrive() {
  const configs = await cfJson('GET', `/accounts/${accountId}/hyperdrive/configs`);
  const existing = configs.find((c) => c.name === hyperdriveName);
  if (existing) {
    return { created: false, id: existing.id, name: existing.name, origin: existing.origin };
  }

  const origin = parseOrigin(databaseUrl);
  const created = await cfJson('POST', `/accounts/${accountId}/hyperdrive/configs`, {
    name: hyperdriveName,
    origin,
    caching: { disabled: false },
  });
  return { created: true, id: created.id, name: created.name, origin: created.origin };
}

const dnsBackup = await backupDns();
console.log('DNS_BACKUP', JSON.stringify(dnsBackup));

const hd = await ensureHyperdrive();
console.log('HYPERDRIVE', JSON.stringify({
  created: hd.created,
  id: hd.id,
  name: hd.name,
  origin_host: hd.origin?.host,
  origin_port: hd.origin?.port,
  database: hd.origin?.database,
  user: hd.origin?.user,
}));

fs.writeFileSync('/tmp/livebeyond-hyperdrive.json', JSON.stringify({ id: hd.id, name: hd.name }, null, 2), { mode: 0o600 });
