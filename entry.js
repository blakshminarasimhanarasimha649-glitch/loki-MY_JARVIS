// Test-only wrapper: real Worker + local D1/KV/assets. AI, GitHub, Render, Cloudflare, Gemini and the browser runtime are stubbed; every outbound call is recorded.
import worker from '../worker/index.js';
const calls = [], gh = {}, branches = new Set(['main']), realFetch = globalThis.fetch;
const b64 = s => { let r = ''; for (const x of new TextEncoder().encode(s)) r += String.fromCharCode(x); return btoa(r); };
gh['/repos/me/site/contents/README.md'] = b64('# My site\nhello');
gh['/repos/me/site/contents/app.js'] = b64('const x = ;  // broken');
globalThis.fetch = async (u, o = {}) => {
  const url = String(u), m = o.method || 'GET', h = o.headers || {};
  const known = /^https:\/\/(api\.github\.com|api\.render\.com|api\.cloudflare\.com|generativelanguage\.googleapis\.com|runtime\.example\.com)/;
  if (!known.test(url)) return realFetch(u, o);
  const body = o.body ? JSON.parse(o.body) : null;
  calls.push({ method: m, url, auth: h.authorization || h['x-goog-api-key'] || null, body });
  const J = (d, s = 200) => new Response(JSON.stringify(d), { status: s });
  const path = url.replace('https://api.github.com', '').split('?')[0];
  if (url.startsWith('https://generativelanguage.googleapis.com')) {
    if (h['x-goog-api-key'] === 'bad-gemini-key') return J({ error: { message: 'API key not valid' } }, 400);
    return J({ candidates: [{ content: { parts: [{ text: 'GEMINI-OK' }] } }] });
  }
  if (url.startsWith('https://runtime.example.com/run')) {
    if (h.authorization !== 'Bearer rt-secret') return J({ error: 'unauthorized' }, 401);
    if (body.steps.some(s => s.url && s.url.includes('captcha'))) return J({ ok: false, results: [{ op: 'goto', ok: true }], blocked: 'CAPTCHA / human-verification detected. JARVIS does not bypass it.' });
    return J({ ok: true, results: body.steps.map(s => s.op === 'read' ? { op: 'read', ok: true, text: 'Hello Telugu ✓ live page' } : s.op === 'screenshot' ? { op: 'screenshot', ok: true, screenshot: b64('JPEGDATA') } : { op: s.op, ok: true }) });
  }
  if (path.includes('/contents/') && m === 'GET') { const ref = new URL(url).searchParams.get('ref'), c = gh[path + (ref ? '@' + ref : '')] ?? gh[path]; return c ? J({ sha: 's' + c.length, content: c, html_url: 'https://github.com' + path }) : J({ message: 'Not Found' }, 404); }
  if (path.includes('/contents/') && m === 'PUT') { gh[path + (body.branch ? '@' + body.branch : '')] = body.content; return J({ content: { name: 'f', html_url: 'https://github.com' + path }, commit: { sha: 'c1' } }, 201); }
  if (url.endsWith('/user/repos?per_page=30&sort=updated')) return J([{ name: 'repo1', full_name: 'me/repo1', private: true }]);
  if (url.endsWith('/user')) return J({ login: 'me' });
  if (path === '/repos/me/site' && m === 'GET') return J({ default_branch: 'main' });
  if (path.startsWith('/repos/me/site/git/ref/heads/')) { const b = decodeURIComponent(path.split('/heads/')[1]); return branches.has(b) ? J({ object: { sha: 'sha-' + b } }) : J({ message: 'Not Found' }, 404); }
  if (path === '/repos/me/site/git/refs' && m === 'POST') { branches.add(body.ref.replace('refs/heads/', '')); return J({ ref: body.ref }, 201); }
  if (path === '/repos/me/site/pulls' && m === 'POST') return J({ html_url: 'https://github.com/me/site/pull/5' }, 201);
  if (path === '/repos/me/site/branches') return J([{ name: 'main' }, { name: 'dev' }]);
  if (path === '/repos/me/site/actions/runs') return J({ workflow_runs: [{ id: 7, run_number: 12, name: 'CI', head_branch: 'main', html_url: 'https://github.com/me/site/actions/runs/7', status: 'completed', conclusion: 'failure' }] });
  if (path === '/repos/me/site/actions/runs/7/jobs') return J({ jobs: [{ name: 'build', conclusion: 'failure', steps: [{ name: 'checkout', conclusion: 'success' }, { name: 'npm test', conclusion: 'failure' }] }] });
  if (path.endsWith('/dispatches')) return new Response(null, { status: 204 });
  if (path === '/repos/me/site/deployments') return J([{ id: 3, environment: 'production', sha: 'abcdef123456', created_at: '2026-01-01' }]);
  if (path === '/repos/me/site/deployments/3/statuses') return J([{ state: 'success', environment_url: 'https://site.example.com' }]);
  if (url.includes('/deploys') && m === 'POST') return J({ id: 'dep-1', status: 'created' }, 201);
  if (url.includes('api.render.com/deploy/')) return new Response('', { status: 200 });
  return J({ message: 'unexpected stub call: ' + url }, 500);
};
const AI = { run: async (model, { messages }) => {
  const sys = messages[0].content, last = messages[messages.length - 1].content;
  if (sys.includes('You are the planner')) {
    if (last.includes('commit website')) return { response: JSON.stringify({ steps: [{ title: 'Write index.html' }, { title: 'Commit it to GitHub', tool: 'github.put_file', args: { repo: 'me/site', path: 'index.html', content: '$step1', message: 'init' } }] }) };
    if (last.includes('electricity bill')) return { response: JSON.stringify({ steps: [{ title: 'Draft a reminder' }, { title: 'Pay the electricity bill online' }] }) };
    return { response: '{"steps":[{"title":"Outline the plan"},{"title":"Send the plan by email"}]}' };
  }
  if (sys.includes('Always reply in Hindi')) return { response: 'HINDI-MODE' };
  if (last.includes('Create 5 MCQs')) return { response: '[{"q":"Which nerve supplies deltoid?","options":["Axillary","Radial","Ulnar","Median"],"answer":0,"why":"Axillary nerve (C5-C6)."}]' };
  if (last.includes('Write index.html') || last.includes('self-contained index.html')) return { response: 'Here you go:\n```html\n<h1>Hello Telugu ✓</h1>\n```' };
  if (last.includes('complete corrected')) return { response: 'Fixed:\n```js\nconst x = 1;\n```' };
  return { response: 'STUB[' + model + ']: ' + last.slice(0, 40) };
} };
export default { fetch: async (req, env, ctx) => {
  const p = new URL(req.url).pathname;
  if (p === '/__calls') return new Response(JSON.stringify(calls), { headers: { 'content-type': 'application/json' } });
  if (p === '/__reset') { calls.length = 0; return new Response('ok'); }
  return worker.fetch(req, { ...env, AI }, ctx);
}, scheduled: (e, env, ctx) => worker.scheduled(e, { ...env, AI }, ctx) };
