const token = process.env.CLOUDFLARE_API_TOKEN;
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const zoneId = process.env.CLOUDFLARE_ZONE_ID;
if (!token || !accountId || !zoneId) throw new Error('missing CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_ZONE_ID');
const base = 'https://api.cloudflare.com/client/v4';
const headers = { authorization: `Bearer ${token}` };

const [scriptsRes, hdRes, domainsRes, routesRes] = await Promise.all([
  fetch(`${base}/accounts/${accountId}/workers/scripts`, { headers }),
  fetch(`${base}/accounts/${accountId}/hyperdrive/configs`, { headers }),
  fetch(`${base}/accounts/${accountId}/workers/domains`, { headers }),
  fetch(`${base}/zones/${zoneId}/workers/routes`, { headers }),
]);
for (const [label, res] of [['workers_scripts', scriptsRes], ['hyperdrive', hdRes], ['worker_domains', domainsRes], ['zone_routes', routesRes]]) {
  const body = await res.json().catch(() => null);
  console.log(`\n[${label}] HTTP ${res.status} success=${body?.success ?? null}`);
  if (body?.errors?.length) console.log('errors', JSON.stringify(body.errors));
  if (Array.isArray(body?.result)) {
    console.table(body.result.map((x) => ({
      id: x.id,
      name: x.name,
      pattern: x.pattern,
      script: x.script,
      hostname: x.hostname,
      service: x.service,
      host: x.origin?.host,
      port: x.origin?.port,
      database: x.origin?.database,
      created_on: x.created_on,
      modified_on: x.modified_on,
    })));
  }
}
