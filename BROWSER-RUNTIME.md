# Browser agent: hosting the Playwright runtime (separate from Cloudflare)

Cloudflare Workers cannot run a persistent Chromium, so the browser agent talks to a small service you host: `browser-runtime/`. JARVIS calls it only from the Worker, with a secret you choose.

## Safety rules built into the runtime
- Refuses to start without `RUNTIME_SECRET`; every call needs `Authorization: Bearer <secret>`.
- **Read-only mode is the default** (`browser.read`): opens pages, reads text/links, screenshots; blocks form submits and clicks.
- **Act mode** (`browser.run`, Level 2) only after you approve the exact steps: click, fill, select, press, upload (from JARVIS Files), download (saved to JARVIS Files).
- Top-level navigation only to the domains allowed for that run (redirects elsewhere are blocked); every request must resolve to a **public** IP (blocks localhost, private networks, cloud-metadata addresses).
- Never types into password, one-time-code or card/PIN fields. If a **CAPTCHA, human-verification or one-time-code** prompt appears it **stops and tells you**; it never bypasses it, nor logins/MFA/paywalls.
- Fresh private browser context every run (no saved cookies), one run at a time, 90-second limit.

## Option A (recommended, ₹0): your own PC + a free Cloudflare tunnel
1. Install Node.js. In the `browser-runtime` folder: `npm install` then `npx playwright install chromium --with-deps` (downloads a browser once).
2. Choose a secret (16+ random characters). Start: `RUNTIME_SECRET=your-long-secret node server.js` (Windows PowerShell: `$env:RUNTIME_SECRET="your-long-secret"; node server.js`).
3. Install `cloudflared` (Cloudflare's free tunnel) and run `cloudflared tunnel --url http://localhost:8080`. It prints an `https://….trycloudflare.com` address. (Quick tunnels change each time and have no uptime promise: paste the new address into Connections when it changes, or set up a named tunnel with a domain you own.)
4. In JARVIS **Connections**: *Browser runtime URL* = that https address; *Browser runtime secret* = your secret.
5. Test: Connections → Run an action → `browser.read` with a URL.

## Option B: Render free web service (always-online, but slow)
Create a new **Web Service → Docker** from this folder on GitHub (`browser-runtime/Dockerfile`), instance type *Free*, environment variable `RUNTIME_SECRET`. Render's free instances have little memory/CPU and sleep when idle (first call after a sleep can take about a minute, and heavy pages may fail). Use the https address Render gives you.

## Not recommended
Hugging Face Spaces: Docker Spaces are now a paid feature. Oracle Cloud "Always Free" VMs work but need a card for verification.

## Behaviour you should expect
Browser steps start on the next **one-minute cron tick** (the free Worker cannot hold a long request), so a browser task may wait up to a minute before it starts.

## Status
The runtime's safety logic has 29 automated checks against a mock browser (`npm run test:runtime`). It was **not** run against real Chromium in the build environment: do the checklist in docs/TESTING.md after you host it.
