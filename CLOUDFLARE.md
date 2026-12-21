# Cloudflare deployment guide

One Worker serves both the API and the dashboard (Workers Static Assets, Cloudflare's current approach; same free plan as Pages). Data: D1 (tasks, history, files), KV (rate limits, lockouts). AI: Workers AI.

## Deploy
`bash deploy.sh` (see SETUP-BEGINNER.md) or manually: `npm install` → `npx wrangler login` → `npx wrangler d1 create jarvis-db` → `npx wrangler kv namespace create jarvis-kv` → put both ids in `wrangler.toml` → `npx wrangler d1 migrations apply jarvis-db --remote` → `npx wrangler deploy` → `openssl rand -base64 32 | npx wrangler secret put VAULT_KEY`.

## Environment variables and secrets
| Name | Type | Purpose |
|------|------|---------|
| `VAULT_KEY` | **secret** (required) | encrypts saved tokens and 2FA secrets (AES-GCM) |
| `ALLOW_REGISTRATION` | var, optional | `1` lets more people register (they get the read-only *viewer* role) |
| `MODEL`, `ALLOWED_MODELS` | var | Workers AI model(s) |
| `GEMINI_MODEL` | var | default Gemini model name (also editable in Settings) |
| `PBKDF2_ITER` | var | password hashing cost (100000 default; lower only if the free plan rejects sign-in) |
| `SLICE_MS`, `KICK_MS`, `AI_RATE`, `TOOL_RATE` | var, advanced | task slice length (20000), resume throttle, per-minute limits |
Bindings in `wrangler.toml`: `AI`, `DB`, `KV`, `ASSETS`. Cron: every minute. **No secret is in the code.** Your GitHub/Cloudflare/Render/Gemini/browser tokens are NOT environment variables: you enter them in the app (encrypted in D1).

## Free-plan facts that shaped the design (check Cloudflare's current limits page)
- A free Worker has a small CPU budget per request (about 10 ms): hashing is configurable; AI/network waiting does not count.
- Work after a response (`waitUntil`) gets about 30 seconds, so long tasks run in slices and are resumed by the **1-minute cron** (which has a much longer wall-time budget). Browser steps run on that tick.
- Daily request, D1 and Workers AI (neurons) quotas exist; JARVIS stops with an error when a free quota is used up and never turns on paid features. Android polling uses about 8,600 requests/day per phone at the default 10-second interval.

## Auto-deploy from GitHub
Push the project to your repo, add repo secrets `CLOUDFLARE_API_TOKEN` (Workers edit permission) and `CLOUDFLARE_ACCOUNT_ID`, commit the real D1/KV ids in `wrangler.toml`; `.github/workflows/deploy.yml` applies migrations and deploys on every push to `main`.

## Upgrading an existing v4 install
`npx wrangler d1 migrations apply jarvis-db --remote` (applies `0002_v5_agents.sql`; it marks your existing account as owner) then `npx wrangler deploy`.
