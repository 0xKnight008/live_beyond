/**
 * Idempotently ensure proxied DNS record for api.livebeyond.io.
 * Cloudflare's standard placeholder for proxied IPv6-only origin is AAAA 100::.
 */
const token = process.env.CLOUDFLARE_API_TOKEN;
const zoneId = process.env.CLOUDFLARE_ZONE_ID;
if (!token || !zoneId) throw new Error('Missing CLOUDFLARE_API_TOKEN or CLOUDFLARE_ZONE_ID');
const base = 'https://api.cloudflare.com/client/v4';
const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const name = 'api.livebeyond.io';

const list = await fetch(`${base}/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`, { headers });
const listBody = await list.json();
if (!listBody.success) throw new Error(JSON.stringify(listBody.errors));
const existing = listBody.result.find((r) => r.type === 'AAAA' && r.name === name);
if (existing) {
  console.log(JSON.stringify({ action: 'existing', id: existing.id, type: existing.type, name: existing.name, content: existing.content, proxied: existing.proxied }));
  process.exit(0);
}

const res = await fetch(`${base}/zones/${zoneId}/dns_records`, {
  method: 'POST',
  headers,
  body: JSON.stringify({ type: 'AAAA', name, content: '100::', ttl: 1, proxied: true, comment: 'livebeyond-api Worker route placeholder' }),
});
const body = await res.json();
if (!res.ok || !body.success) throw new Error(JSON.stringify(body.errors));
console.log(JSON.stringify({ action: 'created', id: body.result.id, type: body.result.type, name: body.result.name, content: body.result.content, proxied: body.result.proxied }));
