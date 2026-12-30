# LiveBeyond CI/CD

This repository uses GitHub Actions for pull-request validation and path-scoped production releases.

## Pipeline behavior

Workflow: `.github/workflows/livebeyond-cicd.yml`

### Pull requests

For changes under `web/**`:

- `npm ci`
- `npm run lint`
- `npm run build`
- Verify prerendered route files
- PR preview version upload is **disabled by default** since `livebeyond-site` preview URLs are off; set Actions variable `LIVEBEYOND_ENABLE_PR_PREVIEWS=true` only after a dedicated preview Worker is configured

For changes under `backend/**` or `contracts/**`:

- `npm ci`
- `npm test`
- `npm run typecheck`
- `npm run worker:typecheck`
- `wrangler deploy --dry-run`

Fork pull requests never receive repository Cloudflare secrets. Build, lint, and test checks still run; the preview upload stays off unless explicitly enabled for a dedicated preview Worker.

### Merges to `main`

The workflow detects changed paths:

- `web/**` deploys Worker `livebeyond-site` and verifies the public site routes.
- `backend/**` or `contracts/**` deploys Worker `livebeyond-api`, verifies `/health`, and optionally runs the production smoke suite.
- A workflow dispatch can deploy `all`, `web`, or `api` on demand.

The `production` GitHub Environment is used for deployment jobs. Configure required reviewers in GitHub if manual production approval is desired; with no reviewers, merges to `main` deploy automatically after checks pass.

## Required GitHub configuration

### Actions secrets

| Name | Required for | Purpose |
| --- | --- | --- |
| `CLOUDFLARE_API_TOKEN` | Web/API deploy and PR preview upload | Cloudflare Wrangler authentication. The token must permit the target Workers, routes/custom domains, and Hyperdrive binding used by the API. |
| `LIVEBEYOND_INTERNAL_TOKEN` | Optional production smoke | Value for the API's `INTERNAL_API_TOKEN` secret. Required when `LIVEBEYOND_RUN_PROD_SMOKE=true`. |
| `LIVEBEYOND_DATABASE_URL` | Optional database smoke assertions | PostgreSQL/Supabase connection string for CI smoke assertions. Store as a secret; never commit it. |

### Actions variables

| Name | Required for | Example / note |
| --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Web/API deploy | 32-character Cloudflare account ID. |
| `LIVEBEYOND_HYPERDRIVE_ID` | API deploy | 32-character Hyperdrive config ID. The committed Wrangler config contains a zero placeholder; CI replaces it from this variable. |
| `LIVEBEYOND_RUN_PROD_SMOKE` | Optional | Set to `true` only after both smoke secrets are configured. |
| `LIVEBEYOND_ENABLE_PR_PREVIEWS` | Optional | Defaults to off. Set `true` only after a dedicated non-production preview Worker with reachable preview URLs exists; the current `livebeyond-site` has `preview_urls: false`. |

Configure these in **Settings → Secrets and variables → Actions**.

## Local/self-hosted operations

The ArkClaw host keeps root-only deployment files outside Git:

- `/root/.openclaw/.secrets/livebeyond-cf.env`
- `/root/.openclaw/.secrets/livebeyond-api-internal-token`
- `/root/.openclaw/.env`

The DevOp skill `livebeyond-api-deploy` owns the host-side runbook, rollback procedure, and production smoke wrapper. GitHub Actions is the primary PR/merge automation; DevOp handles failed runs, production verification, incident triage, and rollback.

## Safety rules

- Both production Workers (`livebeyond-site`, `livebeyond-api`) serve only through custom domains (`livebeyond.io`, `www.livebeyond.io`, `api.livebeyond.io`). Their `workers.dev` production endpoints and version preview URLs are disabled in Wrangler config (`workers_dev: false`, `preview_urls: false`) and in the Cloudflare dashboard; do not re-enable them without an explicit decision.
- Never commit Cloudflare tokens, internal API tokens, database URLs, `.dev.vars`, `.env`, or Wrangler local state.
- Do not enable production smoke until the smoke secrets are configured.
- Do not mix the static site Worker (`livebeyond-site`) with the API Worker (`livebeyond-api`).
- DNS/Route/Hyperdrive deletion or rollback remains a separate, explicitly approved production operation.
- A successful `wrangler deploy` is not a complete API release unless `/health` and the applicable smoke checks pass.
