# Setup guide for beginners (budget: ₹0)

> Telugu lo chepali ante: mundu Cloudflare + GitHub free accounts, tarvata oka PC lo `bash deploy.sh`, aa link phone lo install. Migatha vi optional, okokati add cheskovachu.

You need: an Android phone with Chrome, a free **Cloudflare** account, a free **GitHub** account, and ONE computer (PC/laptop) for the one-time deploy. Time: about 30 minutes for the core, plus 10 minutes per optional extra.

## Part 1: Core (mandatory)
1. **Make accounts**: cloudflare.com (free) and github.com (free). Turn on 2-step verification on both.
2. **Install Node.js** (LTS) from nodejs.org on your computer. Windows users: also install *Git for Windows* (it gives you "Git Bash").
3. **Unzip** `jarvis-ai.zip`. Open a terminal (Git Bash on Windows) inside the folder.
4. Run: `bash deploy.sh`
   - A browser opens once so you can log in to Cloudflare and click *Allow*.
   - The script creates your database (D1) and storage (KV), applies the database migrations, deploys, and generates your private encryption key (`VAULT_KEY`).
   - At the end it prints your link: `https://jarvis-ai.<your-name>.workers.dev`.
5. **Open that link IMMEDIATELY and create your account.** The first account becomes the owner and registration then closes for everyone else.
6. On your phone open the link in **Chrome** → ⋮ menu → **Install app**.
7. In **Settings → Security** turn on **2-step verification** (Google Authenticator / Aegis).
8. If login or sign-up says *"Worker exceeded resource limits"*: open `wrangler.toml`, change `PBKDF2_ITER = "100000"` to `"30000"`, run `npx wrangler deploy`, and try again (the free plan allows very little CPU per request; see docs/SECURITY.md).

## Part 2: Optional extras (each one is independent)
| Extra | Guide |
|-------|-------|
| GitHub / Cloudflare / Render control | docs/GITHUB.md and the *Connections* tab |
| Gemini as a second AI brain (free key) | Get a key at aistudio.google.com → Connections → Gemini key → Settings → AI brain (read the privacy note first) |
| Browser automation | docs/BROWSER-RUNTIME.md |
| Phone control (speak, notify, open apps) | docs/ANDROID.md |
| Extra protection in front of the whole site | Cloudflare Zero Trust → Access → add an application for your workers.dev address, allow only your email (free plan) |

## Part 3: Daily use
- Type or speak in Telugu, English, Hindi or 21 other languages. Replies follow your language automatically (or pick one under *Reply language*).
- **Agent Activity** shows which agents are working. **AI Agents** has *Playbooks* (ready workflows) and task history.
- Anything that changes something outside JARVIS shows you the exact request and waits for **Approve & run**.

## Updating later
Unzip the new version over the old folder, run `npx wrangler d1 migrations apply jarvis-db --remote` then `npx wrangler deploy`. Your data is kept.
