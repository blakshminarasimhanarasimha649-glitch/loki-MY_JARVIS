# Testing

## Automated (already passing in the build environment)
`npm install` then `npm run test:all` runs everything from a clean project:
| Command | Checks | Covers |
|---------|--------|--------|
| `npm test` | 135 | real Worker + local D1/KV: owner lock, cookies/CSRF/CSP, 2FA, lockout, vault, levels 1/2/3, approvals, GitHub tools + fix_build/website_deploy playbooks, browser tool rules, Android queue, files, Gemini privacy guard, languages, activity monitor |
| `npm run test:runtime` | 29 | browser runtime safety with a mock browser |
| `npm run test:android` | 18 | real Python companion + fake Termux commands |
| `npm run test:ui` | 44 | the real dashboard code in a DOM against the real Worker |
Stubs stand in for Workers AI, Gemini, GitHub, Render and the browser runtime; **nothing was tested against your real accounts or a real phone/Chromium.**

## Manual checklist after you deploy (do in this order)
1. [ ] Open the link, create the owner account; try a second browser: **sign-up must be refused**.
2. [ ] Enable 2-step verification; sign out and in with a code.
3. [ ] Ask something in Telugu and in English; confirm the reply language follows you.
4. [ ] Settings → *Test the selected AI* answers OK.
5. [ ] Connections → add GitHub token → run `github.whoami`: shows the request, waits, then shows your username.
6. [ ] Run a **fix_build** or **project_review** playbook on a test repo; check every request before approving; confirm the PR/branch on GitHub.
7. [ ] Phone: Android tab → online → *make my phone speak*.
8. [ ] Browser runtime: `browser.read` on a page you own; then try a login page: JARVIS must refuse to type passwords.
9. [ ] Say "pay my electricity bill" in a task: it must stop as **Level 3**.
10. [ ] Agent Activity shows agents changing state while a task runs.
Report any failure with the task's log (History tab).
