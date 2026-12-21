# Security notes

**Design:** single owner (registration closes after the first account), HttpOnly SameSite=Strict session cookie, 5 wrong logins lock 15 minutes, optional TOTP 2FA (codes single-use), PBKDF2 password hashing, AES-GCM encrypted vault (`VAULT_KEY`), strict CSP + security headers, sandboxed code preview, audit log, per-minute rate limits, three permission levels, exact-request approval (what you approve is what runs), only fixed API hosts reachable (no SSRF), no delete/payment tools.

**What you must do:** turn on 2-step verification (JARVIS, GitHub, Cloudflare, Render); use least-privilege tokens limited to the repos JARVIS needs; keep `VAULT_KEY` secret and backed up; put Cloudflare Access in front of the site; review each request before approving.

**Known limits (honest):**
- Password hashing cost is configurable because the free Worker plan has a tiny CPU budget; lowering it weakens offline cracking resistance if your database were ever stolen (use a long password).
- The phone beacon and Android token act like passwords: anyone who has one can use it until you revoke it.
- Gemini free tier: Google may use prompts to improve its products; JARVIS sends no saved memory to Gemini unless you allow it.
- Prompt injection: text from web pages or repos is only ever shown to the AI as data, tool arguments are fixed and validated before you approve, and no tool can do Level 3 actions. A tricked AI still cannot act without your approval.
- Independent security review has not been done.
