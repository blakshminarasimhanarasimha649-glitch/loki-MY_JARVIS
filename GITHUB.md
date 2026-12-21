# GitHub setup guide

JARVIS uses GitHub's official REST API with **your own fine-grained personal access token** (stored encrypted, never shown again, never sent to the browser). OAuth apps are not used: a token you control is simpler and can be limited to chosen repositories.

## Create the token
GitHub → your photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
- **Repository access**: *Only select repositories* → pick the repos JARVIS may touch (not "All").
- **Expiration**: 30–90 days (put a reminder).
- **Permissions** (Repository): Metadata *Read* · Contents *Read and write* · Pull requests *Read and write* · Issues *Read and write* · Actions *Read and write* (only if you want to dispatch workflows) · Deployments *Read*.
- Copy the token → JARVIS **Connections → GitHub token → Save**. Revoke it on GitHub any time.

## What JARVIS can do (Level 1 = read, Level 2 = asks you first)
| Tool | Level | Notes |
|------|-------|-------|
| whoami, list_repos, list_branches, list_dir, get_file | 1 | read only |
| list_runs, latest_failure | 1 | finds the failed run and the exact failing job/step |
| list_deployments | 1 | deployment status |
| create_repo, create_branch, put_file (commit), create_pr, create_issue, dispatch_workflow | 2 | exact request shown first; commits and branches are re-read to verify |
No tool deletes repositories, changes settings, or edits secrets.

## Playbooks
- **fix_build**: latest failure → read the file → AI proposes the full corrected file → new branch → commit → pull request. You approve each write; you review and merge the PR yourself.
- **website_deploy**: generate `index.html` → commit → deploy hook → wait → read the live site → compare.
- **project_review**, **bolt_prepare**.

## Bolt.new
Bolt has no public control API. Documented flow: JARVIS writes `BOLT_PROMPT.md` (and can save it to your repo) → in Bolt paste the prompt, or use Bolt's GitHub integration to import the repo (the repo needs a default branch/content) → when Bolt syncs commits back to GitHub, ask JARVIS to run *project_review* or *fix_build* on them.

## Cloudflare and Render connections
- Cloudflare: **My Profile → API Tokens → Create Token → Custom**: Account → *Workers Scripts: Read*, *Cloudflare Pages: Read*. Add the **Account ID** (dashboard → Workers & Pages).
- Render: **Account Settings → API Keys**. Deploy hooks: service → **Settings → Deploy Hook**; Cloudflare Pages: project → **Settings → Builds → Deploy hooks**. Save the hook URL under *Deploy hooks* in Connections (stored encrypted, never displayed).
