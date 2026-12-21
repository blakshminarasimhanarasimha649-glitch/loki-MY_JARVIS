# JARVIS AI 5.0: implementation plan and honest status

Inspection of the existing v4 project (before this phase): Cloudflare Worker (auth, 2-step verification, encrypted vault, tool executor with approval, GPS beacon), PWA dashboard, 135 API checks + 31 UI checks. v5 was built **on top of it without deleting working files**.

## Architecture (one brain, many agents)
`Dashboard (PWA)` → `Worker API` → **Task engine** (plan → pick agent per step → permission level → approval → execute → verify → report)
→ agents: GitHub · Bolt · Browser · Android · Website · Coding · Files · Research · Translate · Study · Writing · DevOps · Recovery
→ outside the Worker: **Browser runtime** (Playwright, separate host) and **Android companion** (Termux, outbound-only).
Brain providers: Cloudflare Workers AI (default) or Gemini (opt-in, your own key).

## Phases and status
| # | Phase | Status |
|---|-------|--------|
| 1 | Foundations kept: auth, 2FA, vault, approval, GPS beacon, PWA | Built earlier, still passing |
| 2 | Provider layer (Workers AI + Gemini), privacy guard for Gemini, language handling (24 languages) | Built, tested with stubs |
| 3 | Permission levels 1/2/3, roles, restricted-action blocking | Built, tested |
| 4 | Task engine v5: async planning, leases, slices + 1-minute cron resume, retries, verification, honest reports | Built, tested |
| 5 | GitHub agent: read, branch, commit, PR, Actions, failure detection, workflow dispatch, deployments | Built, tested against a recording stub (not real GitHub) |
| 6 | Bolt agent: prompt + architecture + GitHub hand-off (Bolt has no public control API) | Built (text + GitHub), see limits |
| 7 | Browser agent: runtime service + Worker tools, read-only first, approvals for actions | Runtime built, 29 safety checks with a MOCK browser; real Chromium NOT tested here |
| 8 | Android companion (Termux) + command queue + on-phone confirmation | Built, 18 end-to-end checks with fake Termux commands; real phone NOT tested |
| 9 | Website/app agent, playbooks (website_deploy, fix_build, bolt_prepare, project_review) | Built, tested with stubs |
| 10 | File manager (JARVIS Files, up to 1 MB each, 20 MB total) | Built, tested |
| 11 | Dashboard: Agent Activity, Files, Android, Playbooks, Bolt Studio, Translate, AI settings, permission panel | Built, 44 UI checks |
| 12 | Docs, migrations, env example | Done |

## NOT built (and why)
- **Android Accessibility Service automation** (tapping other apps' screens): needs a native Kotlin app and APK build tooling that are not available here, and cannot be tested without a phone. Termux:API + intents cover speak/notify/open app/open URL/notifications/files instead.
- **Direct control of Bolt.new**: Bolt publishes no control API; only its GitHub import/sync is documented.
- **Live web search**: only the browser agent (once you host the runtime) can read pages.
- **Payments, password changes, account deletion, CAPTCHA/MFA bypass**: Level 3, deliberately impossible.
