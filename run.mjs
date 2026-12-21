// Full API + security test. Starts the real Worker locally (local D1/KV), runs checks, stops it.  Usage: npm test
import { spawn, execSync } from 'node:child_process';
import { createHmac } from 'node:crypto';
import fs from 'node:fs';
const PORT = 8799, B = `http://localhost:${PORT}`, CFG = 'wrangler.test.toml', TOKEN = 'ghp_TESTTOKEN123SECRET';
fs.rmSync('.wrangler/state', { recursive: true, force: true });
execSync(`npx wrangler d1 migrations apply jarvis-db --local -c ${CFG}`, { stdio: 'ignore', input: 'y\n' });
const srv = spawn('npx', ['wrangler', 'dev', '-c', CFG, '--local', '--port', String(PORT), '--var', 'VAULT_KEY:unit-test-vault-key', '--test-scheduled'], { stdio: 'ignore' });
const stop = () => { srv.kill('SIGTERM'); try { execSync('pkill -x workerd'); } catch { } };
process.on('exit', stop);
let jar = '', n = 0, pass = 0, fail = 0;
const ok = (name, c) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + name); };
async function call(method, path, body, o = {}) {
  const r = await fetch(B + path, { method, redirect: 'manual', headers: { 'content-type': o.ct ?? 'application/json', 'cf-connecting-ip': '10.0.0.' + (++n % 250), ...(o.nocookie ? {} : { cookie: o.cookie ?? jar }) }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  const sc = r.headers.get('set-cookie'); if (sc && !o.keep) { const m = sc.match(/jv=([^;]*)/); jar = m && m[1] ? 'jv=' + m[1] : ''; }
  let d; const t = await r.text(); try { d = JSON.parse(t); } catch { d = t; }
  return { s: r.status, d, h: r.headers, sc };
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await sleep(250); } return null; };
const getTask = async id => (await call('GET', '/api/tasks')).d.tasks.find(t => t.id === id);
const calls = async () => (await fetch(B + '/__calls')).json();
const b32 = s => { let bits = ''; for (const c of s) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return Buffer.from(o); };
const totp = (secret, off = 0) => { const c = Math.floor(Date.now() / 30000) + off, b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(c)); const h = createHmac('sha1', b32(secret)).update(b).digest(), o = h[19] & 15; return String(((h[o] & 127) << 24 | h[o + 1] << 16 | h[o + 2] << 8 | h[o + 3]) % 1e6).padStart(6, '0'); };

try {
  await until(async () => { try { return (await fetch(B + '/api/health')).ok; } catch { } }, 60000) || (() => { throw new Error('server did not start'); })();
  const E = 'owner@test.com', PW = 'correct-horse-battery';

  // ---- private single-owner + session hygiene
  let r = await call('POST', '/api/auth/register', { email: E, password: PW });
  ok('first account (owner) can register', r.s === 200 && /jv=/.test(jar));
  ok('session cookie is HttpOnly + SameSite=Strict', /HttpOnly/i.test(r.sc) && /SameSite=Strict/i.test(r.sc));
  ok('token is not returned in the response body', !JSON.stringify(r.d).includes(jar.slice(3)));
  const ownerJar = jar;
  r = await call('POST', '/api/auth/register', { email: 'intruder@test.com', password: 'another-long-password' }, { nocookie: true, keep: true });
  ok('registration is closed after the owner exists (403)', r.s === 403);
  r = await call('POST', '/api/chat', { message: 'x' }, { nocookie: true });
  ok('API without a session is rejected (401)', r.s === 401);
  r = await call('POST', '/api/memory', 'key=a&value=b', { ct: 'application/x-www-form-urlencoded' });
  ok('non-JSON state-changing request rejected (CSRF defence, 415)', r.s === 415);
  r = await call('POST', '/api/auth/register', { email: 'x@y.com', password: 'short' }, { nocookie: true, keep: true });
  ok('short password rejected', r.s === 400);

  // ---- security headers on static pages
  r = await call('GET', '/', undefined, { nocookie: true });
  const csp = r.h.get('content-security-policy') || '';
  ok('main page: strict CSP (no inline script, no framing)', csp.includes("script-src 'self' https://cdnjs.cloudflare.com") && csp.includes("frame-ancestors 'none'") && !/script-src[^;]*unsafe-inline/.test(csp));
  ok('main page: nosniff + HSTS + referrer + permissions policy', r.h.get('x-content-type-options') === 'nosniff' && /max-age/.test(r.h.get('strict-transport-security') || '') && r.h.get('referrer-policy') === 'no-referrer' && /geolocation=\(self\)/.test(r.h.get('permissions-policy') || ''));
  r = await call('GET', '/preview.html', undefined, { nocookie: true });
  ok('preview page: framable only by same origin', (r.h.get('content-security-policy') || '').includes("frame-ancestors 'self'"));
  r = await call('GET', '/api/health', undefined, { nocookie: true });
  ok('API responses are no-store', r.h.get('cache-control') === 'no-store');

  // ---- 2-step verification (TOTP)
  r = await call('POST', '/api/2fa/setup'); const secret = r.d.secret;
  ok('2FA setup returns a secret + otpauth URI', /^[A-Z2-7]{32}$/.test(secret) && r.d.uri.startsWith('otpauth://totp/'));
  r = await call('POST', '/api/2fa/enable', { code: '000000' }); ok('2FA enable rejects a wrong code', r.s === 400);
  r = await call('POST', '/api/2fa/enable', { code: totp(secret) }); ok('2FA enable accepts a correct code', r.s === 200);
  r = await call('POST', '/api/auth/login', { email: E, password: PW }, { nocookie: true, keep: true });
  ok('login now demands a 2FA code (no session issued)', r.d.need_2fa === true && !r.sc);
  r = await call('POST', '/api/auth/login', { email: E, password: PW, code: '123456' }, { nocookie: true, keep: true });
  ok('login with wrong 2FA code fails', r.s === 401 && !r.sc);
  const good = totp(secret, 1);
  r = await call('POST', '/api/auth/login', { email: E, password: PW, code: good }, { nocookie: true });
  ok('login with right password + code works', r.s === 200 && /jv=/.test(jar));
  const jar2 = jar;
  r = await call('POST', '/api/auth/login', { email: E, password: PW, code: good }, { nocookie: true, keep: true });
  ok('the same 2FA code cannot be reused (replay protection)', r.s === 401);

  // ---- vault (encrypted tokens)
  jar = jar2;
  r = await call('PUT', '/api/vault', { name: 'github', value: TOKEN }); ok('save GitHub token', r.s === 200);
  r = await call('PUT', '/api/vault', { name: 'render', value: 'rnd_TESTKEY12345' }); ok('save Render key', r.s === 200);
  r = await call('PUT', '/api/vault', { name: 'hook:site', value: 'https://evil.example.com/steal' }); ok('non-Render/Cloudflare deploy-hook URL rejected', r.s === 400);
  r = await call('PUT', '/api/vault', { name: 'hook:site', value: 'https://api.render.com/deploy/srv-abc123?key=SECRETKEY' }); ok('Render deploy hook accepted', r.s === 200);
  r = await call('PUT', '/api/vault', { name: 'evil', value: 'whatever' }); ok('unknown connection name rejected', r.s === 400);
  r = await call('GET', '/api/vault'); ok('vault lists names only, never values', r.d.items.length === 3 && !JSON.stringify(r.d).includes(TOKEN));
  const dump = execSync(`npx wrangler d1 execute jarvis-db --local -c ${CFG} --command "SELECT name, ct FROM secrets"`, { encoding: 'utf8' });
  ok('database holds only ciphertext (token not in plaintext)', dump.includes('github') && !dump.includes(TOKEN) && !dump.includes('SECRETKEY'));

  // ---- tools: approval gate, exact request, verified execution
  await fetch(B + '/__reset');
  r = await call('POST', '/api/tasks/tool', { tool: 'github.list_repos', args: {} }); let id = r.d.id;
  let t = await until(async () => { const x = await getTask(id); return x.status === 'awaiting_approval' && x; });
  ok('read-only action ALSO waits for approval (ask-before-personal-data default)', !!t && t.plan[0].preview.startsWith('GET api.github.com/user/repos'));
  ok('nothing was sent to GitHub before approval', (await calls()).length === 0);
  await call('POST', `/api/tasks/${id}/approve`);
  t = await until(async () => { const x = await getTask(id); return x.status === 'done' && x; });
  let c = await calls();
  ok('after approval: exactly one GitHub call with the stored token', c.length === 1 && c[0].url.includes('/user/repos') && c[0].auth === 'Bearer ' + TOKEN);
  ok('result is verified in the report', !!t && /Verified actions/.test(t.result) && t.plan[0].output.includes('repo1'));

  await fetch(B + '/__reset');
  r = await call('POST', '/api/tasks/tool', { tool: 'render.deploy', args: { service_id: 'srv-abc123' } }); id = r.d.id;
  t = await until(async () => { const x = await getTask(id); return x.status === 'awaiting_approval' && x; });
  ok('write action shows the exact request and waits', t.plan[0].preview === 'POST api.render.com/v1/services/srv-abc123/deploys' && (await calls()).length === 0);
  await call('POST', `/api/tasks/${id}/cancel`);
  await sleep(500); ok('cancelled action never runs', (await getTask(id)).status === 'cancelled' && (await calls()).length === 0);
  r = await call('POST', '/api/tasks/tool', { tool: 'render.deploy', args: { service_id: 'srv-abc123' } }); id = r.d.id;
  await until(async () => (await getTask(id)).status === 'awaiting_approval'); await call('POST', `/api/tasks/${id}/approve`);
  t = await until(async () => { const x = await getTask(id); return x.status === 'done' && x; }); c = await calls();
  ok('approved Render deploy ran once with the Render key', c.length === 1 && c[0].method === 'POST' && c[0].auth === 'Bearer rnd_TESTKEY12345' && /dep-1|created/.test(t.plan[0].output));

  await fetch(B + '/__reset');
  r = await call('POST', '/api/tasks/tool', { tool: 'hook.trigger', args: { name: 'site' } }); id = r.d.id;
  t = await until(async () => { const x = await getTask(id); return x.status === 'awaiting_approval' && x; });
  ok('deploy-hook preview never reveals the secret URL', !JSON.stringify(t).includes('SECRETKEY'));
  await call('POST', `/api/tasks/${id}/approve`); await until(async () => (await getTask(id)).status === 'done'); c = await calls();
  ok('approved hook called the saved URL', c.length === 1 && c[0].url === 'https://api.render.com/deploy/srv-abc123?key=SECRETKEY');

  r = await call('POST', '/api/tasks/tool', { tool: 'github.put_file', args: { repo: 'bad repo!', path: 'a', content: 'x' } }); ok('invalid repo name rejected before any approval', r.s === 400);
  r = await call('POST', '/api/tasks/tool', { tool: 'github.put_file', args: { repo: 'me/site', path: '../../etc/passwd', content: 'x' } }); ok('path traversal rejected', r.s === 400);
  r = await call('POST', '/api/tasks/tool', { tool: 'shell.exec', args: { cmd: 'rm -rf /' } }); ok('unknown tool rejected', r.s === 400);
  r = await call('POST', '/api/tasks/tool', { tool: 'cloudflare.list_pages', args: {} }); id = r.d.id;
  await until(async () => (await getTask(id)).status === 'awaiting_approval'); await call('POST', `/api/tasks/${id}/approve`);
  t = await until(async () => { const x = await getTask(id); return x.status === 'failed' && x; });
  ok('missing connection fails honestly (not faked)', !!t && /Not connected/.test(t.log.join(' ')));

  // ---- AI-planned task: text step -> commit with $step1 -> approval -> real call with that exact text
  await fetch(B + '/__reset');
  r = await call('POST', '/api/tasks', { instruction: 'make a page and commit website to my repo', agent: 'auto' }); id = r.d.id;
  t = await until(async () => { const x = await getTask(id); return x.status === 'awaiting_approval' && x; });
  ok('planner produced a tool step; its content is the previous step output', !!t && t.plan[1].tool === 'github.put_file' && t.plan[1].resolved.content === '<h1>Hello Telugu ✓</h1>\n');
  ok('preview shows what will be committed; nothing sent yet', /PUT api\.github\.com\/repos\/me\/site\/contents\/index\.html/.test(t.plan[1].preview) && (await calls()).length === 0);
  await call('POST', `/api/tasks/${id}/approve`);
  t = await until(async () => { const x = await getTask(id); return x.status === 'done' && x; }); c = await calls();
  const put = c.find(x => x.method === 'PUT');
  ok('commit made with exactly the approved text (UTF-8 base64 round-trip)', !!put && Buffer.from(put.body.content, 'base64').toString('utf8') === '<h1>Hello Telugu ✓</h1>\n' && put.body.message === 'init');
  ok('final report lists the verified real action', /github\.put_file/.test(t.result.split('Verified actions')[1] || ''));

  // ---- GPS: consented device + background beacon
  await call('POST', '/api/devices', { name: 'My Phone', phone: '+91 98765 43210', imei: '356938035643809', history_consent: true });
  r = await call('POST', '/api/devices/1/beacon'); const tok = r.d.token;
  ok('beacon link created (random secret token)', /^[A-Za-z0-9]{20,}$/.test(tok));
  r = await call('GET', `/api/beacon/${tok}?id=1&lat=17.385&lon=78.4867&batt=80`, undefined, { nocookie: true });
  ok('Traccar-style GET report accepted without a login (token is the credential)', r.s === 200);
  r = await call('POST', `/api/beacon/${tok}`, { _type: 'location', lat: 17.41, lon: 78.51, batt: 70 }, { nocookie: true });
  ok('OwnTracks-style JSON report accepted', r.s === 200);
  r = await call('GET', '/api/devices'); const dv = r.d.devices[0];
  ok('device shows latest GPS + battery, and never exposes the link hash', dv.lat === 17.41 && dv.lng === 78.51 && dv.battery === 0.7 && dv.beacon === 1 && !('beacon_hash' in dv));
  r = await call('GET', '/api/devices/1/history'); ok('location history kept because the owner consented', r.d.history.length === 2);
  r = await call('GET', `/api/beacon/${tok}?lat=999&lon=0`, undefined, { nocookie: true }); ok('invalid coordinates rejected', r.s === 400);
  r = await call('GET', `/api/beacon/${'a'.repeat(32)}?lat=1&lon=1`, undefined, { nocookie: true }); ok('wrong token rejected (404)', r.s === 404);
  r = await call('GET', `/api/devices/lookup?by=imei&value=356938035643809`); ok('IMEI lookup only returns the owner’s registered device, with an honesty note', r.d.device?.name === 'My Phone' && /not possible/.test(r.d.note));
  await call('DELETE', '/api/devices/1/beacon');
  r = await call('GET', `/api/beacon/${tok}?lat=1&lon=1`, undefined, { nocookie: true }); ok('revoked link stops working immediately', r.s === 404);


  // ================= v5: levels, playbooks, GitHub agent, browser, Android, files, Gemini, languages, activity =================
  const cron = () => fetch(B + '/__scheduled?cron=*+*+*+*+*').catch(() => { });
  const finish = async (id, max = 10) => {
    for (let i = 0; i < max; i++) {
      const t = await until(async () => { const x = await getTask(id); if (x.status === 'running') await cron(); return ['awaiting_approval', 'done', 'failed', 'cancelled'].includes(x.status) && x; }, 25000);
      if (!t || t.status !== 'awaiting_approval') return t; await call('POST', `/api/tasks/${id}/approve`);
    } return getTask(id);
  };
  const tool = async (name, args, max = 3) => { const r = await call('POST', '/api/tasks/tool', { tool: name, args }); return r.s === 200 ? finish(r.d.id, max) : { err: r }; };
  const hdr = (tok) => ({ 'content-type': 'application/json', 'x-node-token': tok });
  const droid = (path, body, tok) => fetch(B + path, { method: 'POST', headers: hdr(tok), body: JSON.stringify(body) }).then(async r => ({ s: r.status, d: await r.json().catch(() => ({})) }));
  await fetch(B + '/__reset');

  r = await call('GET', '/api/permissions');
  ok('permission levels 1/2/3 are published; Level 3 has no tools', r.d.levels.length === 3 && r.d.levels[0].tools.includes('github.get_file') && r.d.levels[1].tools.includes('github.put_file') && r.d.levels[1].tools.includes('browser.run') && r.d.levels[2].tools.length === 0 && r.d.role === 'owner');

  r = await call('POST', '/api/tasks', { instruction: 'plain plan', agent: 'auto' }); id = r.d.id;
  const first = (await getTask(id)).status;
  t = await until(async () => { const x = await getTask(id); return x.status === 'awaiting_approval' && x; });
  ok('task states: Planning -> plan created -> Waiting for approval', ['planning', 'running', 'awaiting_approval'].includes(first) && /Planning/.test(t.log.join(' ')) && /Plan created with 2 steps/.test(t.log.join(' ')) && t.plan[1].level === 2);
  await call('POST', `/api/tasks/${id}/cancel`);

  await fetch(B + '/__reset');
  r = await call('POST', '/api/tasks', { instruction: 'remind me and pay the electricity bill', agent: 'auto' }); id = r.d.id;
  t = await until(async () => { const x = await getTask(id); return ['failed', 'done', 'awaiting_approval'].includes(x.status) && x; });
  ok('Level 3 (payment) step is blocked and never executed', t.status === 'failed' && t.plan[1].restricted === true && t.plan[1].level === 3 && t.plan[1].status === 'blocked' && /Level 3/.test(t.log.join(' ')) && (await calls()).length === 0);

  // ----- GitHub agent
  await fetch(B + '/__reset');
  t = await tool('github.get_file', { repo: 'me/site', path: 'README.md' }); ok('github.get_file reads a repo file', t.status === 'done' && t.plan[0].output.includes('# My site'));
  t = await tool('github.list_branches', { repo: 'me/site' }); ok('github.list_branches', t.plan[0].output.includes('main, dev'));
  t = await tool('github.latest_failure', { repo: 'me/site' }); ok('build-error detection: names the failing job and step', t.status === 'done' && /Job "build" failed at step\(s\): npm test/.test(t.plan[0].output));
  t = await tool('github.list_deployments', { repo: 'me/site' }); ok('deployment status tracking', /production.*success.*site\.example\.com/.test(t.plan[0].output));
  t = await tool('github.dispatch_workflow', { repo: 'me/site', workflow: 'ci.yml', ref: 'main' }); ok('trigger an authorized workflow (Level 2, approved)', t.status === 'done' && t.plan[0].level === 2 && (await calls()).some(c => c.method === 'POST' && c.url.endsWith('/actions/workflows/ci.yml/dispatches') && c.body.ref === 'main'));
  t = await tool('github.create_branch', { repo: 'me/site', name: 'feature/x1' }); ok('create branch is verified by read-back', t.status === 'done' && t.plan[0].verified === true && /Verified by reading it back: true/.test(t.plan[0].output));
  r = await call('POST', '/api/tasks/tool', { tool: 'github.put_file', args: { repo: 'me/site', path: 'a.js', content: 'NOCHANGE' } }); ok('a "NOCHANGE" AI answer is never committed', r.s === 400);
  r = await call('POST', '/api/tasks/tool', { tool: 'github.dispatch_workflow', args: { repo: 'me/site', workflow: '../../x', ref: 'main' } }); ok('workflow name validated', r.s === 400);

  await fetch(B + '/__reset');
  r = await call('POST', '/api/playbooks/fix_build', { inputs: { repo: 'me/site', file: 'app.js' } }); id = r.d.id; ok('fix_build playbook starts', r.s === 200);
  t = await finish(id, 12); c = await calls();
  const putFix = c.find(x => x.method === 'PUT' && x.url.includes('/contents/app.js')), pr = c.find(x => x.url.endsWith('/pulls'));
  ok('fix_build: 5 approvals, branch + commit + PR all done', t.status === 'done' && t.plan.filter(s => s.tool).every(s => s.status === 'done'));
  ok('fix is committed on a NEW branch with exactly the AI-corrected file', !!putFix && /^jarvis-fix-/.test(putFix.body.branch) && Buffer.from(putFix.body.content, 'base64').toString() === 'const x = 1;\n');
  ok('pull request opened from that branch; commit read-back verified', pr.body.head === putFix.body.branch && pr.body.base === 'main' && t.plan[4].verified === true && /pull\/5/.test(t.result));
  r = await call('POST', '/api/playbooks/fix_build', { inputs: { repo: 'bad repo', file: 'a' } }); ok('playbook inputs validated (400)', r.s === 400);
  r = await call('POST', '/api/playbooks/nope', { inputs: {} }); ok('unknown playbook (404)', r.s === 404);
  r = await call('GET', '/api/playbooks'); ok('4 playbooks available', r.d.playbooks.length === 4);

  // ----- browser agent through the (stub) runtime
  await call('PUT', '/api/vault', { name: 'browser_url', value: 'https://runtime.example.com' }); await call('PUT', '/api/vault', { name: 'browser_secret', value: 'rt-secret' });
  r = await call('PUT', '/api/vault', { name: 'browser_url', value: 'http://runtime.example.com' }); ok('browser runtime URL must be https', r.s === 400);
  await fetch(B + '/__reset');
  r = await call('POST', '/api/playbooks/website_deploy', { inputs: { description: 'a school website', repo: 'me/site', hook: 'site', site_url: 'https://site.example.com/', wait: 1 } }); id = r.d.id;
  t = await finish(id, 12); c = await calls();
  const idx = c.find(x => x.method === 'PUT' && x.url.includes('/contents/index.html')); let rt = c.find(x => x.url.startsWith('https://runtime.example.com'));
  ok('website_deploy: generate -> GitHub commit -> deploy hook -> wait -> browser inspect -> compare', t.status === 'done' && t.plan.length === 6 && t.plan.every(s => s.status === 'done'));
  ok('the website HTML written by the coding agent is what was committed', Buffer.from(idx.body.content, 'base64').toString() === '<h1>Hello Telugu ✓</h1>\n' && c.some(x => x.url === 'https://api.render.com/deploy/srv-abc123?key=SECRETKEY'));
  ok('browser step ran read-only on the site domain only, with the runtime secret', rt.body.mode === 'read' && rt.body.allow.join() === 'site.example.com' && rt.auth === 'Bearer rt-secret' && t.plan[4].output.includes('Hello Telugu ✓ live page'));
  r = await call('GET', '/api/files'); const shot = r.d.files.find(f => /^screenshot-.*\.jpg$/.test(f.name));
  ok('screenshot was saved to JARVIS Files', !!shot && shot.mime === 'image/jpeg');
  r = await call('GET', '/api/files/' + shot.id); ok('screenshot downloadable (base64)', Buffer.from(r.d.b64, 'base64').toString() === 'JPEGDATA');

  await fetch(B + '/__reset');
  t = await tool('browser.run', { url: 'https://site.example.com/', steps: JSON.stringify([{ op: 'click', selector: 'text=Sign in' }, { op: 'fill', selector: '#q', value: 'hello' }]) }); c = await calls(); rt = c.find(x => x.url.startsWith('https://runtime.example.com'));
  ok('browser.run is Level 2: exact steps shown, runs in act mode after approval', t.status === 'done' && t.plan[0].level === 2 && /BROWSER act on \[site\.example\.com\]: goto .* click "text=Sign in" -> fill "#q" = "hello"/.test(t.plan[0].preview) && rt.body.mode === 'act' && rt.body.steps[0].op === 'goto');
  for (const [name, args] of [['unknown step', { url: 'https://site.example.com/', steps: '[{"op":"eval","code":"1"}]' }], ['private IP', { url: 'http://192.168.1.1/admin', steps: '[{"op":"click","selector":"a"}]' }], ['localhost', { url: 'http://localhost:8080/', steps: '[{"op":"click","selector":"a"}]' }], ['metadata IP', { url: 'http://169.254.169.254/', steps: '[{"op":"read"}]' }], ['too many steps', { url: 'https://site.example.com/', steps: JSON.stringify(Array(16).fill({ op: 'wait' })) }]]) { r = await call('POST', '/api/tasks/tool', { tool: 'browser.run', args }); ok(`browser.run rejects: ${name}`, r.s === 400); }
  t = await tool('browser.read', { url: 'https://site.example.com/captcha' }); ok('CAPTCHA: task stops honestly and says JARVIS does not bypass it', t.status === 'failed' && /STOPPED: CAPTCHA/.test(t.plan[0].output) && /does not bypass/.test(t.plan[0].output));
  await call('PUT', '/api/vault', { name: 'browser_secret', value: 'wrong-secret-xx' });
  t = await tool('browser.read', { url: 'https://site.example.com/' }); ok('wrong runtime secret fails honestly (not faked)', t.status === 'failed' && /unauthorized/.test(t.plan[0].output)); await call('PUT', '/api/vault', { name: 'browser_secret', value: 'rt-secret' });

  // ----- Android companion protocol
  t = await tool('android.battery', {}); ok('phone action while no companion is online fails honestly', t.status === 'failed' && /offline/.test(t.log.join(' ')));
  r = await call('POST', '/api/android/nodes', { name: 'Pixel' }); const nodeTok = r.d.token; ok('phone companion registered (token shown once)', r.s === 200 && nodeTok.length >= 40);
  r = await call('GET', '/api/android/nodes'); ok('node is offline until it polls; token never listed', r.d.nodes[0].online === false && !JSON.stringify(r.d).includes(nodeTok));
  ok('wrong phone token rejected (401)', (await droid('/api/android/poll', {}, 'x'.repeat(40))).s === 401);
  ok('poll without cookie but with the right token works; no commands yet', (await droid('/api/android/poll', {}, nodeTok)).d.cmds.length === 0);
  r = await call('GET', '/api/android/nodes'); ok('node is online after polling', r.d.nodes[0].online === true);
  r = await call('POST', '/api/tasks/tool', { tool: 'android.speak', args: { text: 'నమస్కారం JARVIS' } }); id = r.d.id;
  await until(async () => (await getTask(id)).status === 'awaiting_approval'); ok('nothing queued for the phone before approval', (await droid('/api/android/poll', {}, nodeTok)).d.cmds.length === 0);
  await call('POST', `/api/tasks/${id}/approve`); await until(async () => (await getTask(id)).plan[0].status === 'waiting_device');
  let pl = (await droid('/api/android/poll', {}, nodeTok)).d; const cmd = pl.cmds[0];
  ok('approved command reaches the phone with its exact arguments', cmd.cmd === 'speak' && cmd.args.text === 'నమస్కారం JARVIS' && cmd.confirm === false);
  ok('a command is delivered only once', (await droid('/api/android/poll', {}, nodeTok)).d.cmds.length === 0);
  ok('unknown command id rejected', (await droid('/api/android/result', { id: 99999, ok: true }, nodeTok)).s === 404);
  await droid('/api/android/result', { id: cmd.id, ok: true, output: 'spoken' }, nodeTok);
  t = await until(async () => { const x = await getTask(id); return x.status === 'done' && x; }); ok('phone result completes the task (event-driven resume)', !!t && t.plan[0].output === 'spoken');
  r = await call('POST', '/api/tasks/tool', { tool: 'android.notifications', args: {} }); id = r.d.id; await until(async () => (await getTask(id)).status === 'awaiting_approval'); await call('POST', `/api/tasks/${id}/approve`);
  await until(async () => (await getTask(id)).plan[0].status === 'waiting_device'); pl = (await droid('/api/android/poll', {}, nodeTok)).d;
  ok('private-data phone action is Level 2 and carries the on-phone confirm flag', pl.cmds[0].cmd === 'notifications' && pl.cmds[0].confirm === true && (await getTask(id)).plan[0].level === 2);
  await droid('/api/android/result', { id: pl.cmds[0].id, ok: false, output: 'Declined on the phone' }, nodeTok);
  t = await until(async () => { const x = await getTask(id); return x.status === 'failed' && x; }); ok('declining on the phone fails the task honestly', !!t && /Declined on the phone/.test(t.plan[0].output));
  r = await call('POST', '/api/tasks/tool', { tool: 'android.open_app', args: { package: 'x; rm -rf /' } }); ok('bad app package rejected before approval', r.s === 400);
  r = await call('POST', '/api/tasks/tool', { tool: 'android.read_file', args: { path: '../../etc/passwd' } }); ok('phone path traversal rejected', r.s === 400);
  const ndump = execSync(`npx wrangler d1 execute jarvis-db --local -c ${CFG} --command "SELECT token_hash FROM android_nodes"`, { encoding: 'utf8' }); ok('phone token stored only as a hash', !ndump.includes(nodeTok));

  // ----- files
  r = await call('POST', '/api/files', { name: 'notes.txt', mime: 'text/plain', b64: Buffer.from('BPT anatomy notes ✓').toString('base64') }); const fid = r.d.id; ok('upload a file', r.s === 200 && fid > 0);
  r = await call('GET', '/api/files/' + fid); ok('download returns the same bytes', Buffer.from(r.d.b64, 'base64').toString() === 'BPT anatomy notes ✓');
  t = await tool('files.read', { id: fid }); ok('File agent can read it (after approval)', t.status === 'done' && t.plan[0].output.includes('BPT anatomy notes'));
  t = await tool('files.write', { name: 'plan.md', content: '# Plan' }); ok('File agent can create files', t.status === 'done' && /Saved as file #/.test(t.plan[0].output));
  r = await call('POST', '/api/files', { name: '../x.txt', b64: 'QQ==' }); ok('bad file name rejected', r.s === 400);
  r = await call('POST', '/api/files', { name: 'big.bin', b64: 'A'.repeat(1400000) }); ok('file over 1 MB rejected', r.s === 400);
  t = await tool('files.delete', { id: fid }); ok('delete is Level 2 (approval), then gone', t.plan[0].level === 2 && (await call('GET', '/api/files/' + fid)).s === 404);

  // ----- languages
  r = await call('POST', '/api/chat', { message: 'hello', agent: 'assistant', reply_lang: 'hi' }); ok('reply language can be forced (Hindi)', r.d.reply === 'HINDI-MODE');
  r = await call('POST', '/api/chat', { message: 'dhanyavaadaalu', agent: 'assistant', reply_lang: 'auto' }); ok('auto-detect mode adds no forced language', r.d.reply.startsWith('STUB'));
  r = await call('POST', '/api/translate', { text: 'Good morning', to: 'te' }); ok('translation agent works', r.s === 200 && r.d.text.includes('Good morning'));
  r = await call('POST', '/api/translate', { text: 'x', to: 'xx' }); ok('unknown target language rejected', r.s === 400);
  r = await call('POST', '/api/chat', { message: 'translate this please', agent: 'auto' }); ok('intent router: translate -> Translation agent', r.d.agent === 'translate');
  for (const [msg, ag] of [['open the app on my phone', 'android'], ['debug my python code', 'coding'], ['fix the failing github build', 'github'], ['prepare a bolt.new prompt for my idea', 'bolt'], ['నా ఫోన్ పోయింది', 'recovery']]) { r = await call('POST', '/api/chat', { message: msg, agent: 'auto' }); ok(`intent router: "${msg}" -> ${ag}`, r.d.agent === ag); }

  // ----- agent activity monitor
  await fetch(B + '/__reset');
  r = await call('POST', '/api/tasks/tool', { tool: 'github.whoami', args: {} }); id = r.d.id; await until(async () => (await getTask(id)).status === 'awaiting_approval');
  r = await call('GET', '/api/activity'); ok('activity monitor: GitHub agent waiting for approval, orchestrator waiting', r.d.agents.github.state === 'waiting' && r.d.agents.orchestrator.state === 'waiting' && r.d.recent.some(x => x.task === id && x.agent === 'github'));
  await call('POST', `/api/tasks/${id}/cancel`); r = await call('GET', '/api/activity'); ok('activity monitor: back to idle after cancel', r.d.agents.github.state === 'idle');

  // ----- Gemini provider: opt-in, privacy guard, honest errors, safe fallback
  await call('POST', '/api/memory', { key: 'secret-hobby', value: 'chess' }); await fetch(B + '/__reset');
  await call('PUT', '/api/security', { provider: 'gemini' }); r = await call('POST', '/api/ai/test');
  ok('Gemini selected but no key saved: stays on Workers AI (nothing is sent to Google)', r.d.ok === true && r.d.provider === 'workersai' && (await calls()).every(x => !x.url.includes('generativelanguage')));
  await call('PUT', '/api/vault', { name: 'gemini', value: 'good-gemini-key' }); r = await call('POST', '/api/ai/test'); c = await calls(); const g1 = c.find(x => x.url.includes('generativelanguage'));
  ok('Gemini provider works with the key in the x-goog-api-key header (not in the URL)', r.d.provider === 'gemini' && r.d.text === 'GEMINI-OK' && g1.auth === 'good-gemini-key' && !g1.url.includes('good-gemini-key') && g1.url.includes('/models/gemini-flash-latest:generateContent'));
  await fetch(B + '/__reset'); r = await call('POST', '/api/chat', { message: 'hello', agent: 'assistant' }); c = await calls();
  ok('privacy guard: personal memory is NOT sent to Gemini by default', r.d.reply === 'GEMINI-OK' && !JSON.stringify(c.find(x => x.url.includes('generativelanguage')).body).includes('chess'));
  await call('PUT', '/api/security', { gemini_memory: true }); await fetch(B + '/__reset'); await call('POST', '/api/chat', { message: 'hello', agent: 'assistant' }); c = await calls();
  ok('memory is sent to Gemini only after the owner allows it', JSON.stringify(c.find(x => x.url.includes('generativelanguage')).body).includes('chess'));
  await call('PUT', '/api/security', { gemini_model: 'gemini-test-model', gemini_memory: false }); await fetch(B + '/__reset'); await call('POST', '/api/ai/test'); c = await calls();
  ok('the Gemini model name is configurable', c.find(x => x.url.includes('generativelanguage')).url.includes('/models/gemini-test-model:'));
  r = await call('PUT', '/api/security', { gemini_model: 'bad model!' }); ok('invalid model name rejected', r.s === 400);
  await call('PUT', '/api/vault', { name: 'gemini', value: 'bad-gemini-key' }); r = await call('POST', '/api/ai/test');
  ok('strict Gemini mode reports the real Google error', r.d.ok === false && /API key not valid/.test(r.d.error));
  await call('PUT', '/api/security', { provider: 'auto' }); r = await call('POST', '/api/ai/test'); ok('"auto" mode falls back to Workers AI when Gemini fails', r.d.ok === true && r.d.text.startsWith('STUB'));
  await call('PUT', '/api/security', { provider: 'workersai', gemini_model: '' }); r = await call('GET', '/api/security'); ok('settings reflect provider choice', r.d.provider === 'workersai' && r.d.has_gemini === true);
  const mem = await call('GET', '/api/memory'); await call('DELETE', '/api/memory/' + mem.d.items[0].id);

  // ---- password change, sign out everywhere, audit log, brute-force lock
  const secondSession = jar;
  r = await call('POST', '/api/auth/password', { old: 'wrong-old-password', next: 'brand-new-long-password' }); ok('password change needs the current password', r.s === 401);
  r = await call('POST', '/api/auth/login', { email: E, password: PW, code: totp(secret, -1) }, { nocookie: true, keep: true }); const other = (r.sc || '').match(/jv=([^;]*)/)?.[1];
  r = await call('POST', '/api/auth/password', { old: PW, next: 'brand-new-long-password' }); ok('password changed', r.s === 200);
  r = await call('GET', '/api/me', undefined, { cookie: 'jv=' + other }); ok('other sessions are signed out after a password change', r.s === 401);
  r = await call('GET', '/api/me'); ok('current session survives the change', r.s === 200);
  r = await call('GET', '/api/audit?limit=500'); const acts = r.d.items.map(i => i.action).join(' ');
  ok('security log recorded sign-ins, approvals, vault changes and tool runs', /login_failed/.test(acts) && /task_approve/.test(acts) && /vault_set:github/.test(acts) && /tool:github\.put_file:HTTP 201/.test(acts));
  r = await call('POST', '/api/auth/logout-all'); r = await call('GET', '/api/me'); ok('sign out everywhere ends the session', r.s === 401);
  let last; for (let i = 0; i < 6; i++) last = await call('POST', '/api/auth/login', { email: E, password: 'wrong-password-' + i }, { nocookie: true, keep: true });
  ok('5 wrong attempts lock the account (429)', last.s === 429);
  r = await call('POST', '/api/auth/login', { email: E, password: 'brand-new-long-password', code: totp(secret, 1) }, { nocookie: true, keep: true });
  ok('even the right password is refused while locked', r.s === 429);
} catch (e) { fail++; console.log('FAIL (crashed): ' + e.message); }
console.log(`\n${pass} passed, ${fail} failed`); stop(); process.exit(fail ? 1 : 0);
