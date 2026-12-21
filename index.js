// JARVIS AI - Cloudflare Worker backend (D1 + KV + Workers AI). Free-tier friendly.
const enc = new TextEncoder();
const J = (d, s = 200, h = {}) => new Response(JSON.stringify(d), { status: s, headers: { 'content-type': 'application/json', ...h } });
const b64 = b => btoa(String.fromCharCode(...new Uint8Array(b)));
const sha = async s => b64(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const rnd = n => b64(crypto.getRandomValues(new Uint8Array(n))).replace(/[^a-zA-Z0-9]/g, '');
const Q = (env, sql, ...a) => env.DB.prepare(sql).bind(...a);
const err = (m, status = 400) => Object.assign(new Error(m), { status });

async function pbkdf2(pw, salt, it = 100000) {
  const k = await crypto.subtle.importKey('raw', enc.encode(pw), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: it, hash: 'SHA-256' }, k, 256));
}
async function audit(env, uid, action) {
  await Q(env, 'INSERT INTO audit(user_id,action,ts) VALUES(?,?,?)', uid, action, Date.now()).run();
}
async function limit(env, key, max, win = 60) {
  const k = `rl:${key}:${Math.floor(Date.now() / 1000 / win)}`;
  const n = +(await env.KV.get(k) || 0);
  if (n >= max) throw err('Rate limit reached. Try again in a minute.', 429);
  await env.KV.put(k, String(n + 1), { expirationTtl: win * 2 });
  if (key.startsWith('ai:')) { // usage monitoring: AI calls per user per day
    const dk = `use:${key.slice(3)}:${new Date().toISOString().slice(0, 10)}`;
    await env.KV.put(dk, String(+(await env.KV.get(dk) || 0) + 1), { expirationTtl: 172800 });
  }
}
const cookieOf = (req, n) => ((req.headers.get('cookie') || '').split(/;\s*/).find(c => c.startsWith(n + '=')) || '').slice(n.length + 1);
const setCookie = (url, t, age = 604800) => ({ 'set-cookie': `jv=${t}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${url.protocol === 'https:' ? '; Secure' : ''}` });
async function authUser(req, env) {
  const t = cookieOf(req, 'jv'); // HttpOnly session cookie: JavaScript can never read it
  if (!t) return null;
  return Q(env, 'SELECT u.id,u.email,u.role FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires>?', await sha(t), Date.now()).first();
}
async function newSession(env, uid) {
  const t = rnd(40);
  await Q(env, 'INSERT INTO sessions(token_hash,user_id,expires) VALUES(?,?,?)', await sha(t), uid, Date.now() + 7 * 864e5).run();
  return t;
}


// ---------- Vault (AES-GCM at rest) & TOTP 2-step verification ----------
const ub64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function vkey(env) {
  if (!env.VAULT_KEY) throw err('Server is missing the VAULT_KEY secret. Run: npx wrangler secret put VAULT_KEY', 503);
  return crypto.subtle.importKey('raw', await crypto.subtle.digest('SHA-256', enc.encode(env.VAULT_KEY)), 'AES-GCM', false, ['encrypt', 'decrypt']);
}
async function seal(env, text) { const iv = crypto.getRandomValues(new Uint8Array(12)); return b64(iv) + '.' + b64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await vkey(env), enc.encode(text))); }
async function unseal(env, s) { const [iv, ct] = s.split('.'); return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ub64(iv) }, await vkey(env), ub64(ct))); }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const b32enc = u => { let bits = '', o = ''; for (const x of u) bits += x.toString(2).padStart(8, '0'); for (let i = 0; i < bits.length; i += 5) o += B32[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)]; return o; };
const b32dec = s => { let bits = ''; for (const c of s) bits += B32.indexOf(c).toString(2).padStart(5, '0'); const o = []; for (let i = 0; i + 8 <= bits.length; i += 8) o.push(parseInt(bits.slice(i, i + 8), 2)); return new Uint8Array(o); };
async function hotp(secret, counter) {
  const k = await crypto.subtle.importKey('raw', b32dec(secret), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const buf = new ArrayBuffer(8); new DataView(buf).setBigUint64(0, BigInt(counter));
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', k, buf)), o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, '0');
}
async function totpOk(env, u, code) { // +-30s window, every code usable once (replay protection)
  const secret = await unseal(env, u.totp_secret), c = Math.floor(Date.now() / 30000);
  for (const d of [-1, 0, 1]) if (await hotp(secret, c + d) === String(code || '').trim()) {
    const k = `totp:${u.id}:${c + d}`; if (await env.KV.get(k)) return false; await env.KV.put(k, '1', { expirationTtl: 120 }); return true;
  }
  return false;
}
async function checkPw(env, uid, pwd) { const u = await Q(env, 'SELECT * FROM users WHERE id=?', uid).first(); return u && (await pbkdf2(String(pwd || ''), u.salt, u.iter || 100000)) === u.pass_hash ? u : null; }

// ---------- AI: provider abstraction (Workers AI is the default; Gemini is opt-in) ----------
const LANGS = { te: 'Telugu', en: 'English', hi: 'Hindi', ta: 'Tamil', kn: 'Kannada', ml: 'Malayalam', bn: 'Bengali', mr: 'Marathi', gu: 'Gujarati', pa: 'Punjabi', ur: 'Urdu', es: 'Spanish', fr: 'French', de: 'German', it: 'Italian', pt: 'Portuguese', ru: 'Russian', ar: 'Arabic', zh: 'Chinese', ja: 'Japanese', ko: 'Korean', id: 'Indonesian', tr: 'Turkish', vi: 'Vietnamese' };
const BASE = `You are JARVIS AI 5.0, the central brain of a private personal multi-agent system. You understand Telugu (Telugu script or English letters/Tenglish), Hindi, English and other major languages. By default, detect the language of the user's latest message and reply in that language (keep technical terms in English when useful). Be accurate and concise. You only generate text: real actions (GitHub, browser, phone, files) happen only through approved tool steps, so never claim you did something unless a tool result says so. If unsure, say so.`;
const AGENTS = {
  assistant: 'Role: Personal Assistant. Help with planning, daily schedules, to-do lists and productivity. Give reminders as lists the user can copy.',
  study: 'Role: Study agent for BPT/physiotherapy, anatomy, physiology, biochemistry, NEET and EAPCET. Explain step by step with mnemonics, tables and exam tips.',
  coding: 'Role: Coding and debugging agent (HTML, CSS, JavaScript, Python, Java, Android, APIs). Explain bugs, give corrected code in fenced code blocks, and explain why.',
  website: 'Role: Website Builder. Produce complete, responsive, accessible source code. When asked for one file, give ONE self-contained index.html (HTML+CSS+JS) in a single fenced code block and nothing else after it.',
  research: 'Role: Research agent. You have NO live web access unless page text from a browser step is given to you: say so, separate well-known facts from uncertain ones, and never invent sources, URLs or citations.',
  writing: 'Role: Writing agent for emails, applications, assignments, reports and presentations. Match the requested tone and language.',
  translate: 'Role: Translation agent. Translate faithfully, keep names/numbers/formatting, and output only the translation unless asked otherwise.',
  automation: 'Role: Automation/DevOps agent for GitHub, Cloudflare, Render and websites. Plan workflows and write files/scripts. Real actions happen only through approved tool steps.',
  github: 'Role: GitHub agent. Analyse repositories, build logs and code. When fixing code, output the COMPLETE corrected file in one fenced code block. If the failure is not caused by the given file, output exactly NOCHANGE.',
  bolt: 'Role: Bolt.new project assistant. Bolt has no public control API: you prepare (1) a complete, beginner-safe Bolt prompt, (2) the architecture and file tree, (3) deployment configuration, using free-tier friendly stacks. The user pastes the prompt into Bolt or imports the GitHub repo in Bolt; you never claim to control Bolt.',
  browser: 'Role: Browser agent. You summarise page text given to you and propose read-only or approved browser steps. You never bypass CAPTCHA, logins, MFA or paywalls.',
  android: 'Role: Android companion agent. You can ask the phone to speak, notify, open an app/URL or work in its JARVIS folder, only through approved tool steps and only while the Termux companion is online.',
  files: 'Role: File manager agent. Organise, summarise and generate files stored in JARVIS Files.',
  recovery: 'Role: Device Recovery guide. Only suggest official methods: Google Find Hub (android.com/find), police complaint, telecom operator, India CEIR (ceir.gov.in). Never help track another person or locate a phone from a number or IMEI alone.'
};
const AGENT_IDS = Object.keys(AGENTS);
const ALLOWED = env => (env.ALLOWED_MODELS || env.MODEL).split(',').map(s => s.trim());
const GEM = 'https://generativelanguage.googleapis.com/v1beta/models/';
async function gemini(env, uid, messages, max, model) {
  const key = await secret(env, uid, 'gemini');
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  const contents = messages.filter(m => m.role !== 'system').map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const r = await fetch(GEM + encodeURIComponent(model) + ':generateContent', { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents, generationConfig: { maxOutputTokens: max } }) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw err(`Gemini error ${r.status}: ${d.error?.message || 'request failed'}${r.status === 404 ? ' (check the model name in Settings)' : ''}`, 502);
  const t = (d.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
  if (!t) throw err('Gemini returned no text (blocked or empty).', 502);
  return t;
}
async function providerOf(env, uid) {
  if (!uid) return { p: 'workersai', pref: 'workersai' };
  const u = await Q(env, 'SELECT provider,gemini_model,gemini_memory FROM users WHERE id=?', uid).first();
  const has = u && u.provider !== 'workersai' && !!(await Q(env, 'SELECT 1 FROM secrets WHERE user_id=? AND name=?', uid, 'gemini').first());
  return { p: has ? 'gemini' : 'workersai', pref: u?.provider || 'workersai', model: u?.gemini_model, mem: !!u?.gemini_memory };
}
async function ai(env, messages, max = 1500, model) {
  const pr = await providerOf(env, env.uid);
  if (pr.p === 'gemini') {
    try { return await gemini(env, env.uid, messages, max, pr.model || env.GEMINI_MODEL || 'gemini-flash-latest'); }
    catch (e) { if (pr.pref === 'gemini') throw e; /* "auto" falls back to Workers AI */ }
  }
  const m = model && ALLOWED(env).includes(model) ? model : env.MODEL;
  const r = await env.AI.run(m, { messages, max_tokens: max });
  return (r.response || '').trim() || '(empty response)';
}
async function systemPrompt(env, uid, agent, replyLang) {
  let a = AGENTS[agent];
  if (!a && agent && agent.startsWith('plugin:')) {
    const p = await Q(env, 'SELECT prompt FROM plugins WHERE id=? AND user_id=? AND enabled=1', +agent.slice(7), uid).first();
    if (p) a = 'Custom skill instructions (user-defined): ' + p.prompt.slice(0, 1500);
  }
  const pr = await providerOf(env, uid);
  let ml = '';
  if (pr.p !== 'gemini' || pr.mem) { // privacy guard: personal memory is NOT sent to Gemini unless the owner allowed it
    const mem = (await Q(env, 'SELECT k,v FROM memory WHERE user_id=? ORDER BY id DESC LIMIT 20', uid).all()).results;
    ml = mem.length ? '\nUser-approved memory and project context:\n' + mem.map(x => `- ${x.k}: ${x.v}`).join('\n') : '';
  }
  const lang = replyLang && replyLang !== 'auto' && LANGS[replyLang] ? `\nAlways reply in ${LANGS[replyLang]}.` : '';
  return `${BASE}\n${a || AGENTS.assistant}${lang}${ml}`;
}

// ---------- Intent routing (free keyword router; the planner may refine per step) ----------
const INTENTS = [
  ['bolt', /bolt\.new|\bbolt\b/i],
  ['github', /github|\brepo(sitory)?\b|pull request|\bcommit\b|గిట్\s?హబ్/i],
  ['automation', /cloudflare|\brender\b|\bdeploy|డిప్లాయ్/i],
  ['android', /my phone|android|termux|notification|open (the )?app|నా ఫోన్‌?లో|मेरे फोन/i],
  ['browser', /browse|open (the )?(website|site|page)|visit |screenshot|fill (the )?form|scrape/i],
  ['recovery', /lost (my )?(phone|mobile)|find my (phone|device)|stolen (phone|mobile)|\bimei\b|\bceir\b|ఫోన్ పోయ|మొబైల్ పోయ|फोन खो|मोबाइल खो/i],
  ['translate', /\btranslate\b|అనువాదం|अनुवाद/i],
  ['website', /website|landing page|web ?page|portfolio site|వెబ్\s?సైట్|वेबसाइट/i],
  ['coding', /\b(code|coding|debug|bug|python|java|javascript|html|css|api|function|script)\b|(create|build|make) (an? )?(app|application)\b|కోడ్|డీబగ్|कोड/i],
  ['files', /\b(my files?|uploaded file|organi[sz]e files)\b/i],
  ['study', /anatomy|physiology|biochem|\bbpt\b|\bneet\b|eapcet|\bmcq|syllabus|revision|\bexam|muscle|nerve|bone|నోట్స్|అనాటమీ|ఫిజియాలజీ|పరీక్ష|परीक्षा|नोट्स/i],
  ['writing', /\b(email|letter|assignment|report|essay|presentation|resume)\b|job application|leave application|ఈమెయిల్|లేఖ|దరఖాస్తు|ईमेल|पत्र/i],
  ['research', /\b(research|compare|comparison|summari[sz]e)\b|పరిశోధన|तुलना|शोध/i]
];
const routeAgent = t => (INTENTS.find(([, r]) => r.test(t)) || ['assistant'])[0];

// ---------- Tools (v5): permission levels, exact-request approval, verified results ----------
// Level 1 = safe/reversible (read, analyse). Level 2 = needs your approval (anything that changes something outside JARVIS).
// Level 3 = restricted (payments, passwords, account deletion, security bypass): no tool exists and JARVIS refuses to automate them.
// Safety design: arguments are fixed and validated BEFORE approval, the exact request is shown to the owner,
// and only that stored request runs after approval. Only fixed API hosts are reachable (no SSRF).
const sleep = ms => new Promise(r => setTimeout(r, ms));
const strA = (a, k, { max = 300, req = true, re } = {}) => {
  const v = a?.[k];
  if (v == null || v === '') { if (req) throw err(`Missing argument: ${k}`); return undefined; }
  if (typeof v !== 'string' || v.length > max || (re && !re.test(v))) throw err(`Invalid argument: ${k}`);
  return v;
};
const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/, PATH = /^(?!.*\.\.)[\w./ -]{1,200}$/, SRV = /^srv-[a-z0-9]{6,40}$/, HNAME = /^[a-z0-9_-]{1,30}$/, BRANCH = /^[\w./-]{1,100}$/, WF = /^([\w.-]+\.ya?ml|\d{1,12})$/;
const HOOK_OK = /^https:\/\/(api\.render\.com\/deploy\/|api\.cloudflare\.com\/client\/v4\/pages\/webhooks\/deploy_hooks\/)[\w\-./?=&%]+$/;
const API_OK = /^https:\/\/(api\.github\.com|api\.cloudflare\.com\/client\/v4|api\.render\.com\/v1)\//;
async function secret(env, uid, name) {
  const r = await Q(env, 'SELECT ct FROM secrets WHERE user_id=? AND name=?', uid, name).first();
  if (!r) throw err(`Not connected yet: add "${name}" in Connections first.`);
  return unseal(env, r.ct);
}
async function http(method, url, headers, body) {
  if (!API_OK.test(url) && !HOOK_OK.test(url)) throw err('Blocked URL.');
  const r = await fetch(url, { method, headers: { 'user-agent': 'jarvis-ai', accept: 'application/json', ...headers, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t.slice(0, 400); }
  return { ok: r.ok, status: r.status, data };
}
const bearer = async (c, n) => ({ authorization: 'Bearer ' + await secret(c.env, c.uid, n) });
const gh = async c => ({ ...(await bearer(c, 'github')), 'x-github-api-version': '2022-11-28' });
const cf = c => secret(c.env, c.uid, 'cloudflare_account');
const u8b64 = s => { const u = enc.encode(s); let r = ''; for (let i = 0; i < u.length; i += 8192) r += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(r); };
const b64text = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), ch => ch.charCodeAt(0)));
const encPath = p => p.split('/').map(encodeURIComponent).join('/');
const ghRepo = a => `https://api.github.com/repos/${a.repo}`;
const none = () => ({});
const httpUrl = u => {
  let x; try { x = new URL(u); } catch { throw err('Invalid URL.'); }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password) throw err('Only plain http(s) URLs are allowed.');
  const h = x.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || /^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h) || h.includes(':')) throw err('That address is private and not allowed.');
  return x.toString();
};
const hostOf = u => new URL(u).hostname.toLowerCase();

// ----- files (stored in D1, 1 MB each, 20 MB total) -----
async function saveFile(env, uid, name, mime, b64data) {
  const size = Math.floor(b64data.length * 3 / 4);
  if (size > 1000000) throw err('File too large (max 1 MB).');
  const used = (await Q(env, 'SELECT COALESCE(SUM(size),0) n FROM files WHERE user_id=?', uid).first()).n;
  if (used + size > 20000000) throw err('File storage is full (20 MB). Delete some files first.');
  const r = await Q(env, 'INSERT INTO files(user_id,name,mime,size,data,created) VALUES(?,?,?,?,?,?)', uid, name.slice(0, 80), mime.slice(0, 80), size, b64data, Date.now()).run();
  return r.meta.last_row_id;
}

// ----- browser runtime (separately hosted Playwright service) -----
function parseSteps(txt) {
  let s; try { s = JSON.parse(txt); } catch { throw err('Steps must be valid JSON, e.g. [{"op":"click","selector":"text=Sign in"}]'); }
  if (!Array.isArray(s) || !s.length || s.length > 15) throw err('Give 1-15 steps.');
  return s.map(x => {
    const op = x?.op, str = (k, max = 300, req = true) => { const v = x[k]; if (v == null) { if (req) throw err(`Step "${op}" needs ${k}`); return undefined; } if (typeof v !== 'string' || v.length > max) throw err(`Bad ${k} in step "${op}"`); return v; };
    switch (op) {
      case 'click': return { op, selector: str('selector', 200) };
      case 'fill': return { op, selector: str('selector', 200), value: str('value', 500) };
      case 'select': return { op, selector: str('selector', 200), value: str('value', 200) };
      case 'press': return { op, key: str('key', 20) };
      case 'read': return { op, selector: str('selector', 200, false) };
      case 'links': case 'screenshot': case 'back': return { op };
      case 'wait': return { op, ms: Math.min(+x.ms || 1000, 10000) };
      case 'goto': return { op, url: httpUrl(x.url) };
      case 'upload': if (!Number.isInteger(x.file_id)) throw err('upload needs file_id (number from Files)'); return { op, selector: str('selector', 200), file_id: x.file_id };
      case 'download': return { op, selector: str('selector', 200) };
      default: throw err(`Unknown browser step "${op}"`);
    }
  });
}
async function runtimeCall(c, body) {
  const base = await secret(c.env, c.uid, 'browser_url'), key = await secret(c.env, c.uid, 'browser_secret');
  if (!/^https:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(base)) throw err('Browser runtime URL must start with https:// (see docs/BROWSER-RUNTIME.md).');
  const files = {};
  for (const s of body.steps) if (s.op === 'upload') {
    const f = await Q(c.env, 'SELECT name,mime,data FROM files WHERE id=? AND user_id=?', s.file_id, c.uid).first();
    if (!f) throw err(`File #${s.file_id} not found.`);
    files[s.file_id] = { name: f.name, mime: f.mime, b64: f.data };
  }
  const r = await fetch(base.replace(/\/$/, '') + '/run', { method: 'POST', headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify({ ...body, files }), signal: AbortSignal.timeout(120000) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return { ok: false, status: r.status, data: d, text: `Runtime said: ${d.error || 'HTTP ' + r.status}` };
  let text = '';
  for (const x of d.results || []) {
    if (x.text) text += `[${x.op}] ${x.text}\n`;
    if (x.links) text += `[links] ${x.links.slice(0, 40).map(l => `${l.text} -> ${l.href}`).join('; ')}\n`;
    if (x.screenshot) text += `[screenshot] saved as file #${await saveFile(c.env, c.uid, `screenshot-${Date.now()}.jpg`, 'image/jpeg', x.screenshot)}\n`;
    if (x.download) text += `[download] saved as file #${await saveFile(c.env, c.uid, (x.name || 'download.bin').replace(/[^\w.-]/g, '_'), x.mime || 'application/octet-stream', x.download)}\n`;
    if (x.error) text += `[${x.op}] ERROR: ${x.error}\n`;
  }
  if (d.blocked) text += `STOPPED: ${d.blocked}\n`;
  return { ok: d.ok !== false && !d.blocked, status: r.status, data: { ok: d.ok, blocked: d.blocked }, text: text.slice(0, 8000) };
}

// ----- phone companion (Termux) command queue -----
async function nodeOnline(env, uid) {
  const n = await Q(env, 'SELECT id,last_seen FROM android_nodes WHERE user_id=? ORDER BY last_seen DESC LIMIT 1', uid).first();
  if (!n || Date.now() - n.last_seen > 3 * 60000) throw err('Your phone companion is offline. Open Termux and start JARVIS (see the Android tab).');
  return n;
}
async function queue(c, cmd, args, confirm) {
  const n = await nodeOnline(c.env, c.uid);
  const r = await Q(c.env, 'INSERT INTO android_cmds(user_id,node_id,task_id,cmd,args,confirm,status,created) VALUES(?,?,?,?,?,?,?,?)', c.uid, n.id, c.task || null, cmd, JSON.stringify(args), confirm ? 1 : 0, 'queued', Date.now()).run();
  return { ok: true, status: 202, defer: 'device', cmd: r.meta.last_row_id, data: { queued: true } };
}
const PKG = /^[a-zA-Z][\w]*(\.[\w]+)+$/, FPATH = /^(?!.*\.\.)[\w./ -]{1,150}$/;
const droid = (name, risk, doc, args, check, prev, confirm) => ({ risk, doc, args, check, prev, run: (c, a) => queue(c, name, a, confirm) });

const TOOLS = {
  // GitHub
  'github.whoami': { risk: 'read', doc: 'Show the connected GitHub account', args: {}, check: none, prev: () => 'GET api.github.com/user', run: async c => http('GET', 'https://api.github.com/user', await gh(c)) },
  'github.list_repos': { risk: 'read', doc: 'List your recently updated GitHub repositories', args: {}, check: none, prev: () => 'GET api.github.com/user/repos', run: async c => http('GET', 'https://api.github.com/user/repos?per_page=30&sort=updated', await gh(c)) },
  'github.list_branches': { risk: 'read', doc: 'List branches of a repo', args: { repo: 'owner/name' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }) }), prev: a => `GET ${a.repo}/branches`,
    run: async (c, a) => { const r = await http('GET', `${ghRepo(a)}/branches?per_page=30`, await gh(c)); if (r.ok) r.text = r.data.map(b => b.name).join(', '); return r; } },
  'github.list_dir': { risk: 'read', doc: 'List files in a repo folder', args: { repo: 'owner/name', path: 'string?', branch: 'string?' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }), path: strA(a, 'path', { req: false, re: PATH }) || '', branch: strA(a, 'branch', { req: false, re: BRANCH }) }),
    prev: a => `GET ${a.repo}/contents/${a.path}`,
    run: async (c, a) => { const r = await http('GET', `${ghRepo(a)}/contents/${encPath(a.path)}${a.branch ? '?ref=' + encodeURIComponent(a.branch) : ''}`, await gh(c)); if (r.ok && Array.isArray(r.data)) r.text = r.data.map(f => `${f.type === 'dir' ? '[dir] ' : ''}${f.path}${f.size ? ' (' + f.size + ' B)' : ''}`).join('\n'); return r; } },
  'github.get_file': { risk: 'read', doc: 'Read a file from a GitHub repo', args: { repo: 'owner/name', path: 'string', branch: 'string?' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }), path: strA(a, 'path', { re: PATH }), branch: strA(a, 'branch', { req: false, re: BRANCH }) }),
    prev: a => `GET ${a.repo}/${a.path}${a.branch ? ' @' + a.branch : ''}`,
    run: async (c, a) => { const r = await http('GET', `${ghRepo(a)}/contents/${encPath(a.path)}${a.branch ? '?ref=' + encodeURIComponent(a.branch) : ''}`, await gh(c)); if (r.ok && r.data?.content) r.text = b64text(r.data.content).slice(0, 12000); return r; } },
  'github.create_repo': { risk: 'write', doc: 'Create a new GitHub repository', args: { name: 'string', description: 'string?', private: 'boolean?' },
    check: a => ({ name: strA(a, 'name', { max: 100, re: /^[\w.-]+$/ }), description: strA(a, 'description', { req: false }), private: a.private == null ? true : a.private === true }),
    prev: a => `POST api.github.com/user/repos  name=${a.name}  private=${a.private}`,
    run: async (c, a) => http('POST', 'https://api.github.com/user/repos', await gh(c), { name: a.name, description: a.description || '', private: a.private, auto_init: true }) },
  'github.create_branch': { risk: 'write', doc: 'Create a branch (from the default branch unless "from" is given)', args: { repo: 'owner/name', name: 'string', from: 'string?' },
    check: a => ({ repo: strA(a, 'repo', { re: REPO }), name: strA(a, 'name', { re: BRANCH }), from: strA(a, 'from', { req: false, re: BRANCH }) }),
    prev: a => `POST ${a.repo}/git/refs  new branch ${a.name}${a.from ? ' from ' + a.from : ' from default branch'}`,
    run: async (c, a) => {
      const h = await gh(c); let base = a.from;
      if (!base) { const rr = await http('GET', ghRepo(a), h); if (!rr.ok) return rr; base = rr.data.default_branch; }
      const ref = await http('GET', `${ghRepo(a)}/git/ref/heads/${encPath(base)}`, h); if (!ref.ok) return ref;
      const mk = await http('POST', `${ghRepo(a)}/git/refs`, h, { ref: 'refs/heads/' + a.name, sha: ref.data.object.sha });
      if (mk.ok) { const v = await http('GET', `${ghRepo(a)}/git/ref/heads/${encPath(a.name)}`, h); mk.verified = v.ok; mk.text = `Branch ${a.name} created from ${base}. Verified by reading it back: ${v.ok}`; }
      return mk;
    } },
  'github.put_file': { risk: 'write', doc: 'Create or update one file in a GitHub repo (a commit)', args: { repo: 'owner/name', path: 'string', content: 'text', message: 'string?', branch: 'string?' },
    check: a => { const content = strA(a, 'content', { max: 400000 }); if (content.trim() === 'NOCHANGE') throw err('The AI proposed no change, so nothing will be committed.'); return { repo: strA(a, 'repo', { re: REPO }), path: strA(a, 'path', { re: PATH }), content, message: strA(a, 'message', { req: false, max: 200 }), branch: strA(a, 'branch', { req: false, re: BRANCH }) }; },
    prev: a => `PUT api.github.com/repos/${a.repo}/contents/${a.path}${a.branch ? ' on branch ' + a.branch : ''}  (${a.content.length} chars, starts: ${JSON.stringify(a.content.slice(0, 160))})`,
    run: async (c, a) => {
      const url = `${ghRepo(a)}/contents/${encPath(a.path)}`, h = await gh(c), q = a.branch ? `?ref=${encodeURIComponent(a.branch)}` : '';
      const cur = await http('GET', url + q, h);
      const body = { message: a.message || `Update ${a.path} via JARVIS`, content: u8b64(a.content) };
      if (cur.ok && cur.data?.sha) body.sha = cur.data.sha; if (a.branch) body.branch = a.branch;
      const r = await http('PUT', url, h, body);
      if (r.ok) { const v = await http('GET', url + q, h); r.verified = v.ok && String(v.data?.content || '').replace(/\s/g, '') === body.content; r.text = `Committed ${a.path}${a.branch ? ' on ' + a.branch : ''}. Verified by reading it back: ${r.verified}. ${r.data?.content?.html_url || ''}`; }
      return r;
    } },
  'github.create_pr': { risk: 'write', doc: 'Open a pull request', args: { repo: 'owner/name', title: 'string', head: 'string', base: 'string', body: 'text?' },
    check: a => ({ repo: strA(a, 'repo', { re: REPO }), title: strA(a, 'title', { max: 200 }), head: strA(a, 'head', { re: BRANCH }), base: strA(a, 'base', { re: BRANCH }), body: strA(a, 'body', { req: false, max: 5000 }) }),
    prev: a => `POST ${a.repo}/pulls  ${a.head} -> ${a.base}  title=${JSON.stringify(a.title)}`,
    run: async (c, a) => { const r = await http('POST', `${ghRepo(a)}/pulls`, await gh(c), { title: a.title, head: a.head, base: a.base, body: a.body || '' }); if (r.ok) { r.verified = !!r.data?.html_url; r.text = `Pull request opened: ${r.data.html_url}`; } return r; } },
  'github.create_issue': { risk: 'write', doc: 'Open an issue in a GitHub repo', args: { repo: 'owner/name', title: 'string', body: 'text?' },
    check: a => ({ repo: strA(a, 'repo', { re: REPO }), title: strA(a, 'title', { max: 200 }), body: strA(a, 'body', { req: false, max: 5000 }) }),
    prev: a => `POST api.github.com/repos/${a.repo}/issues  title=${JSON.stringify(a.title)}`,
    run: async (c, a) => http('POST', `${ghRepo(a)}/issues`, await gh(c), { title: a.title, body: a.body || '' }) },
  'github.list_runs': { risk: 'read', doc: 'List recent GitHub Actions runs', args: { repo: 'owner/name', branch: 'string?' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }), branch: strA(a, 'branch', { req: false, re: BRANCH }) }), prev: a => `GET ${a.repo}/actions/runs`,
    run: async (c, a) => { const r = await http('GET', `${ghRepo(a)}/actions/runs?per_page=5${a.branch ? '&branch=' + encodeURIComponent(a.branch) : ''}`, await gh(c)); if (r.ok) r.text = (r.data.workflow_runs || []).map(x => `#${x.run_number} ${x.name} [${x.status}/${x.conclusion || 'pending'}] on ${x.head_branch} ${x.html_url}`).join('\n') || 'No runs.'; return r; } },
  'github.latest_failure': { risk: 'read', doc: 'Find the latest failed Actions run and list the failing jobs/steps (build error detection)', args: { repo: 'owner/name', branch: 'string?' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }), branch: strA(a, 'branch', { req: false, re: BRANCH }) }), prev: a => `GET ${a.repo}/actions/runs?status=failure (+ jobs)`,
    run: async (c, a) => {
      const h = await gh(c), r = await http('GET', `${ghRepo(a)}/actions/runs?status=failure&per_page=1${a.branch ? '&branch=' + encodeURIComponent(a.branch) : ''}`, h);
      if (!r.ok) return r; const run = r.data.workflow_runs?.[0];
      if (!run) { r.text = 'No failed runs found.'; return r; }
      const j = await http('GET', `${ghRepo(a)}/actions/runs/${run.id}/jobs`, h); if (!j.ok) return j;
      const bad = (j.data.jobs || []).filter(x => x.conclusion === 'failure').map(x => `Job "${x.name}" failed at step(s): ${(x.steps || []).filter(s => s.conclusion === 'failure').map(s => s.name).join(', ') || '?'}`);
      r.text = `Run #${run.run_number} "${run.name}" on ${run.head_branch} failed (${run.html_url}).\n${bad.join('\n') || 'No failing job details.'}`; return r;
    } },
  'github.dispatch_workflow': { risk: 'write', doc: 'Trigger a GitHub Actions workflow (workflow_dispatch)', args: { repo: 'owner/name', workflow: 'ci.yml', ref: 'string' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }), workflow: strA(a, 'workflow', { re: WF }), ref: strA(a, 'ref', { re: BRANCH }) }), prev: a => `POST ${a.repo}/actions/workflows/${a.workflow}/dispatches ref=${a.ref}`,
    run: async (c, a) => { const r = await http('POST', `${ghRepo(a)}/actions/workflows/${a.workflow}/dispatches`, await gh(c), { ref: a.ref }); if (r.ok) r.text = 'Workflow dispatch accepted (GitHub returns 204). Check github.list_runs for the new run.'; return r; } },
  'github.list_deployments': { risk: 'read', doc: 'Show recent deployments and their latest status', args: { repo: 'owner/name' }, check: a => ({ repo: strA(a, 'repo', { re: REPO }) }), prev: a => `GET ${a.repo}/deployments`,
    run: async (c, a) => {
      const h = await gh(c), r = await http('GET', `${ghRepo(a)}/deployments?per_page=3`, h); if (!r.ok) return r; let t = '';
      for (const d of r.data) { const s = await http('GET', `${ghRepo(a)}/deployments/${d.id}/statuses?per_page=1`, h); t += `${d.environment} @${String(d.sha).slice(0, 7)} ${d.created_at}: ${s.ok && s.data[0] ? s.data[0].state + ' ' + (s.data[0].environment_url || '') : 'no status'}\n`; }
      r.text = t || 'No deployments.'; return r;
    } },
  // Cloudflare / Render / hooks
  'cloudflare.verify': { risk: 'read', doc: 'Check the Cloudflare token is valid', args: {}, check: none, prev: () => 'GET api.cloudflare.com/client/v4/user/tokens/verify', run: async c => http('GET', 'https://api.cloudflare.com/client/v4/user/tokens/verify', await bearer(c, 'cloudflare')) },
  'cloudflare.list_pages': { risk: 'read', doc: 'List Cloudflare Pages projects', args: {}, check: none, prev: () => 'GET /accounts/<id>/pages/projects', run: async c => http('GET', `https://api.cloudflare.com/client/v4/accounts/${await cf(c)}/pages/projects`, await bearer(c, 'cloudflare')) },
  'cloudflare.list_workers': { risk: 'read', doc: 'List Cloudflare Workers', args: {}, check: none, prev: () => 'GET /accounts/<id>/workers/scripts', run: async c => http('GET', `https://api.cloudflare.com/client/v4/accounts/${await cf(c)}/workers/scripts`, await bearer(c, 'cloudflare')) },
  'render.list_services': { risk: 'read', doc: 'List your Render services', args: {}, check: none, prev: () => 'GET api.render.com/v1/services', run: async c => http('GET', 'https://api.render.com/v1/services?limit=20', await bearer(c, 'render')) },
  'render.list_deploys': { risk: 'read', doc: 'Show recent deploys of a Render service', args: { service_id: 'srv-...' }, check: a => ({ service_id: strA(a, 'service_id', { re: SRV }) }),
    prev: a => `GET api.render.com/v1/services/${a.service_id}/deploys`, run: async (c, a) => http('GET', `https://api.render.com/v1/services/${a.service_id}/deploys?limit=5`, await bearer(c, 'render')) },
  'render.deploy': { risk: 'write', doc: 'Trigger a new deploy of a Render service', args: { service_id: 'srv-...' }, check: a => ({ service_id: strA(a, 'service_id', { re: SRV }) }),
    prev: a => `POST api.render.com/v1/services/${a.service_id}/deploys`, run: async (c, a) => http('POST', `https://api.render.com/v1/services/${a.service_id}/deploys`, await bearer(c, 'render'), {}) },
  'hook.trigger': { risk: 'write', doc: 'Trigger a saved deploy hook (Render or Cloudflare Pages)', args: { name: 'string' }, check: a => ({ name: strA(a, 'name', { re: HNAME }) }),
    prev: a => `POST deploy hook "${a.name}" (URL kept secret)`, run: async (c, a) => http('POST', await secret(c.env, c.uid, 'hook:' + a.name), {}) },
  // Files (inside JARVIS)
  'files.list': { risk: 'read', doc: 'List your JARVIS files', args: {}, check: none, prev: () => 'List JARVIS files',
    run: async c => { const r = (await Q(c.env, 'SELECT id,name,mime,size FROM files WHERE user_id=? ORDER BY id DESC LIMIT 50', c.uid).all()).results; return { ok: true, status: 200, data: {}, text: r.map(f => `#${f.id} ${f.name} (${f.mime}, ${f.size} B)`).join('\n') || 'No files.' }; } },
  'files.read': { risk: 'read', doc: 'Read a text file from JARVIS Files', args: { id: 'number' }, check: a => ({ id: Number.isInteger(a.id) ? a.id : (() => { throw err('Invalid argument: id'); })() }), prev: a => `Read JARVIS file #${a.id}`,
    run: async (c, a) => { const f = await Q(c.env, 'SELECT name,mime,size,data FROM files WHERE id=? AND user_id=?', a.id, c.uid).first(); if (!f) throw err('File not found.', 404); return { ok: true, status: 200, data: {}, text: /^text\/|json|xml|javascript/.test(f.mime) ? b64text(f.data).slice(0, 12000) : `(${f.mime}, ${f.size} bytes: binary file, not shown)` }; } },
  'files.write': { risk: 'read', doc: 'Save a text file into JARVIS Files', args: { name: 'string', content: 'text' }, check: a => ({ name: strA(a, 'name', { max: 80, re: /^[\w.\- ]{1,80}$/ }), content: strA(a, 'content', { max: 200000 }) }), prev: a => `Save JARVIS file "${a.name}" (${a.content.length} chars)`,
    run: async (c, a) => ({ ok: true, status: 200, data: {}, verified: true, text: `Saved as file #${await saveFile(c.env, c.uid, a.name, 'text/plain', u8b64(a.content))}` }) },
  'files.delete': { risk: 'write', doc: 'Delete a file from JARVIS Files', args: { id: 'number' }, check: a => ({ id: Number.isInteger(a.id) ? a.id : (() => { throw err('Invalid argument: id'); })() }), prev: a => `DELETE JARVIS file #${a.id}`,
    run: async (c, a) => { await Q(c.env, 'DELETE FROM files WHERE id=? AND user_id=?', a.id, c.uid).run(); return { ok: true, status: 200, data: {}, text: 'Deleted.' }; } },
  // Browser (separately hosted Playwright runtime)
  'browser.read': { risk: 'read', long: true, doc: 'Open a page READ-ONLY, read its text (optional CSS selector) and optionally take a screenshot', args: { url: 'https://...', selector: 'string?', screenshot: 'boolean?' },
    check: a => ({ url: httpUrl(a.url), selector: strA(a, 'selector', { req: false, max: 200 }), screenshot: a.screenshot === true }),
    prev: a => `BROWSER read-only: open ${a.url}${a.selector ? ' read ' + a.selector : ''}${a.screenshot ? ' + screenshot' : ''}`,
    run: (c, a) => runtimeCall(c, { mode: 'read', allow: [hostOf(a.url)], steps: [{ op: 'goto', url: a.url }, { op: 'read', selector: a.selector }, ...(a.screenshot ? [{ op: 'screenshot' }] : [])] }) },
  'browser.run': { risk: 'write', long: true, doc: 'Run a multi-step browser workflow on a website (click, fill, upload, download). Never bypasses CAPTCHA, MFA, passwords or paywalls', args: { url: 'https://...', steps: 'text (JSON list of steps)', allow: 'string? (extra domains)' },
    check: a => { const url = httpUrl(a.url), steps = parseSteps(a.steps); const allow = [hostOf(url), ...(a.allow ? String(a.allow).split(',').map(s => s.trim().toLowerCase()).filter(h => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)).slice(0, 5) : [])]; return { url, steps: JSON.stringify(steps), allow: allow.join(',') }; },
    prev: a => `BROWSER act on [${a.allow}]: goto ${a.url} -> ` + JSON.parse(a.steps).map(s => s.op + (s.selector ? ` "${s.selector}"` : '') + (s.value != null ? ` = ${JSON.stringify(s.value)}` : '') + (s.file_id ? ` file#${s.file_id}` : '') + (s.key ? ` ${s.key}` : '') + (s.url ? ` ${s.url}` : '')).join(' -> '),
    run: (c, a) => runtimeCall(c, { mode: 'act', allow: a.allow.split(','), steps: [{ op: 'goto', url: a.url }, ...JSON.parse(a.steps)] }) },
  // Android companion (Termux): nothing runs without the installed companion; sensitive ones also ask on the phone
  'android.speak': droid('speak', 'read', 'Make your phone speak a sentence aloud', { text: 'string', lang: 'string?' }, a => ({ text: strA(a, 'text', { max: 500 }), lang: strA(a, 'lang', { req: false, max: 10, re: /^[a-zA-Z-]{2,10}$/ }) }), a => `PHONE speak: ${JSON.stringify(a.text.slice(0, 120))}`),
  'android.notify': droid('notify', 'read', 'Show a notification on your phone', { title: 'string', text: 'string' }, a => ({ title: strA(a, 'title', { max: 80 }), text: strA(a, 'text', { max: 300 }) }), a => `PHONE notification: ${JSON.stringify(a.title)}`),
  'android.open_url': droid('open_url', 'read', 'Open a website on your phone', { url: 'https://...' }, a => ({ url: httpUrl(a.url) }), a => `PHONE open ${a.url}`),
  'android.open_app': droid('open_app', 'read', 'Open an app by package name (e.g. com.whatsapp)', { package: 'string' }, a => ({ package: strA(a, 'package', { max: 100, re: PKG }) }), a => `PHONE open app ${a.package}`),
  'android.battery': droid('battery', 'read', 'Read the phone battery status', {}, none, () => 'PHONE read battery status'),
  'android.notifications': droid('notifications', 'write', 'Read your current phone notifications (private data; also asks on the phone)', {}, none, () => 'PHONE read current notifications (needs on-phone OK)', true),
  'android.list_files': droid('list_files', 'write', 'List files in the phone folder ~/storage/shared/JARVIS', { dir: 'string?' }, a => ({ dir: strA(a, 'dir', { req: false, re: FPATH }) || '' }), a => `PHONE list JARVIS folder ${a.dir}`, true),
  'android.read_file': droid('read_file', 'write', 'Read a text file from the phone JARVIS folder', { path: 'string' }, a => ({ path: strA(a, 'path', { re: FPATH }) }), a => `PHONE read file ${a.path}`, true),
  'android.write_file': droid('write_file', 'write', 'Write a text file into the phone JARVIS folder', { path: 'string', content: 'text' }, a => ({ path: strA(a, 'path', { re: FPATH }), content: strA(a, 'content', { max: 20000 }) }), a => `PHONE write file ${a.path} (${a.content.length} chars)`, true),
  'android.shell': droid('shell', 'write', 'Run one shell command in Termux (disabled on the phone unless you enable it; always asks on the phone)', { cmd: 'string' }, a => ({ cmd: strA(a, 'cmd', { max: 300 }) }), a => `PHONE shell: ${a.cmd}`, true),
  'util.wait': { risk: 'read', doc: 'Wait up to 5 minutes (e.g. for a deployment to finish)', args: { seconds: 'number' }, check: a => ({ seconds: Math.min(300, Math.max(1, Math.floor(+a.seconds || 0))) }), prev: a => `WAIT ${a.seconds}s`, run: async () => ({ ok: true, status: 200, data: {}, text: 'waited' }) }
};
const agentOf = n => ({ github: 'github', cloudflare: 'automation', render: 'automation', hook: 'automation', files: 'files', browser: 'browser', android: 'android', util: 'assistant' }[n.split('.')[0]]);
for (const [n, t] of Object.entries(TOOLS)) { t.level = t.risk === 'read' ? 1 : 2; t.agent = agentOf(n); }

const KEYS = ['name', 'full_name', 'login', 'html_url', 'private', 'id', 'type', 'suspended', 'status', 'updated_at', 'created_at', 'state', 'subdomain', 'production_branch', 'message', 'number', 'title', 'success', 'conclusion', 'head_branch'];
const pick = x => { if (!x || typeof x !== 'object') return x; const o = {}; for (const k of KEYS) if (x[k] != null && typeof x[k] !== 'object') o[k] = x[k]; return Object.keys(o).length ? o : undefined; };
const brief = d => {
  const r = d && typeof d === 'object' ? d : { message: String(d).slice(0, 300) };
  const arr = Array.isArray(r) ? r : Array.isArray(r.result) ? r.result : null;
  const out = arr ? arr.slice(0, 30).map(x => pick(x.service || x.deploy || x)) : pick(r.content || (r.result && typeof r.result === 'object' ? r.result : r)) || r;
  return JSON.stringify(out).slice(0, 3000);
};
const fence = t => { const m = t.match(/```[\w-]*\n([\s\S]*?)```/); return m ? m[1] : t; };
function resolveArgs(args, plan) {
  const o = {};
  for (const [k, v] of Object.entries(args || {})) {
    const m = typeof v === 'string' && v.match(/^\$step(\d+)$/);
    if (m) { const s = plan[+m[1] - 1]; if (!s || s.status !== 'done' || !s.output) throw err(`Step ${m[1]} has no output to use yet`); o[k] = fence(s.output.replace(/^HTTP \d+\n/, '')); } else o[k] = v;
  }
  return o;
}
const askReadsOf = async (env, uid) => (await Q(env, 'SELECT ask_reads FROM users WHERE id=?', uid).first()).ask_reads !== 0;

// ---------- Planning ----------
const SENSITIVE = /\b(send|publish|post|delete|remove|pay|buy|purchase|share|email|submit)\b/i;
// Level 3: never automated. JARVIS stops and tells the owner to do these personally.
const RESTRICTED = /\b(make (a |the )?payments?|pay (the |my |this |our |your )?([\w-]+ ){0,2}(bills?|fees?|invoices?|premium|rent|emi|fine|taxes?)|send money|transfer (money|funds)|change (the |my )?password|reset (the |my )?password|delete (my |the )?account|close (my |the )?account|bypass|circumvent|solve (the )?captcha|crack|enter (the |my )?otp)\b/i;
function normStep(s, askReads, defAgent) {
  const title = String(s.title || s.tool || 'Step').slice(0, 160), T = TOOLS[s.tool];
  const ag = T ? T.agent : (AGENT_IDS.includes(s.agent) ? s.agent : defAgent || 'assistant');
  if (RESTRICTED.test(title) || RESTRICTED.test(JSON.stringify(s.args || {}))) return { title, agent: ag, level: 3, restricted: true, needs_approval: true, status: 'pending' };
  if (T) return { title, agent: ag, tool: s.tool, args: s.args && typeof s.args === 'object' ? s.args : {}, level: T.level, needs_approval: T.level > 1 || askReads, status: 'pending' };
  const sens = !!s.needs_approval || SENSITIVE.test(title);
  return { title, agent: ag, level: sens ? 2 : 1, needs_approval: sens, status: 'pending' };
}
async function makePlan(env, instruction, askReads, defAgent) {
  const toolList = Object.entries(TOOLS).map(([n, t]) => `${n}(${Object.entries(t.args).map(([k, v]) => k + ':' + v).join(', ')}) - ${t.doc}`).join('\n');
  const raw = await ai(env, [
    { role: 'system', content: 'You are the planner of a multi-agent system. Return ONLY JSON: {"steps":[{"title":"...","agent":"one of: ' + AGENT_IDS.join(', ') + '","tool":"optional tool name","args":{}}]} with 2-6 short steps. Steps without "tool" only write text/drafts. Use a tool step ONLY if the user clearly asked to act on GitHub, Cloudflare, Render, files, a website (browser) or their phone, with exact tool and argument names from this list:\n' + toolList + '\nTo pass the text produced by an earlier step as an argument write the string "$stepN" (e.g. "content":"$step1"). Never invent repo names, service ids, URLs or secrets: if unknown, use a plain step that tells the user what is missing. Payments, password changes, account deletion and CAPTCHA/security bypass must never be planned.' },
    { role: 'user', content: instruction }], 1100);
  let steps = [];
  try { steps = JSON.parse(raw.match(/\{[\s\S]*\}/)[0]).steps; } catch { }
  if (!Array.isArray(steps) || !steps.length) steps = [{ title: instruction.slice(0, 120) }];
  return steps.slice(0, 6).map(s => normStep(s, askReads, defAgent));
}

// ---------- Playbooks: deterministic multi-agent workflows (more reliable than free-form planning) ----------
const PLAYBOOKS = {
  website_deploy: { title: 'Build a website, save it to GitHub, deploy it and verify it', inputs: { description: 'text', repo: 'owner/name', hook: 'string? (saved deploy hook name)', site_url: 'https://...? (live URL to verify)', wait: 'number? (seconds to wait after deploy, default 60)' },
    check: i => ({ description: strA(i, 'description', { max: 2000 }), repo: strA(i, 'repo', { re: REPO }), hook: strA(i, 'hook', { req: false, re: HNAME }), site_url: i.site_url ? httpUrl(i.site_url) : undefined, wait: Math.min(300, Math.max(1, Math.floor(+i.wait || 60))) }),
    build: i => [
      { title: 'Generate the complete website as ONE self-contained index.html (responsive, accessible): ' + i.description, agent: 'website' },
      { title: `Commit index.html to ${i.repo}`, tool: 'github.put_file', args: { repo: i.repo, path: 'index.html', content: '$step1', message: 'Add website generated by JARVIS' } },
      ...(i.hook ? [{ title: 'Trigger the deploy hook', tool: 'hook.trigger', args: { name: i.hook } }, { title: 'Wait for the deployment to finish', tool: 'util.wait', args: { seconds: i.wait } }] : []),
      ...(i.site_url ? [{ title: 'Open the live site read-only', tool: 'browser.read', args: { url: i.site_url, screenshot: true } }, { title: 'Compare the live page text with the request. List ONLY problems the page text proves; say "none found" otherwise.', agent: 'research' }] : [])] },
  fix_build: { title: 'Diagnose a failing GitHub build and propose a fix as a pull request', inputs: { repo: 'owner/name', file: 'path of the file to fix', base: 'string? (default main)' },
    check: i => ({ repo: strA(i, 'repo', { re: REPO }), file: strA(i, 'file', { re: PATH }), base: strA(i, 'base', { req: false, re: BRANCH }) || 'main' }),
    build: i => { const br = 'jarvis-fix-' + Date.now().toString(36); return [
      { title: 'Find the latest failed run', tool: 'github.latest_failure', args: { repo: i.repo } },
      { title: `Read ${i.file}`, tool: 'github.get_file', args: { repo: i.repo, path: i.file, branch: i.base } },
      { title: `Using the failure (step 1) and the file (step 2), output ONLY the complete corrected ${i.file} in one fenced code block. If the failure is not caused by this file output exactly NOCHANGE.`, agent: 'github' },
      { title: `Create branch ${br}`, tool: 'github.create_branch', args: { repo: i.repo, name: br, from: i.base } },
      { title: `Commit the fix to ${br}`, tool: 'github.put_file', args: { repo: i.repo, path: i.file, branch: br, content: '$step3', message: 'Fix build failure (proposed by JARVIS)' } },
      { title: 'Open a pull request for your review', tool: 'github.create_pr', args: { repo: i.repo, title: `JARVIS: fix build failure in ${i.file}`, head: br, base: i.base, body: 'Automated fix proposed by JARVIS. Please review before merging.' } }]; } },
  bolt_prepare: { title: 'Prepare a Bolt.new project prompt + architecture (and save it to GitHub)', inputs: { idea: 'text', repo: 'owner/name? (optional)' },
    check: i => ({ idea: strA(i, 'idea', { max: 2000 }), repo: strA(i, 'repo', { req: false, re: REPO }) }),
    build: i => [
      { title: 'Write BOLT_PROMPT.md: (1) one copy-paste prompt for Bolt, (2) architecture, (3) file tree, (4) free-tier deployment config, for: ' + i.idea, agent: 'bolt' },
      ...(i.repo ? [{ title: `Save BOLT_PROMPT.md to ${i.repo}`, tool: 'github.put_file', args: { repo: i.repo, path: 'BOLT_PROMPT.md', content: '$step1', message: 'Add Bolt prompt prepared by JARVIS' } }] : [])] },
  project_review: { title: 'Review the structure of a GitHub project', inputs: { repo: 'owner/name' }, check: i => ({ repo: strA(i, 'repo', { re: REPO }) }),
    build: i => [
      { title: 'List the repository root', tool: 'github.list_dir', args: { repo: i.repo } },
      { title: 'Read the README', tool: 'github.get_file', args: { repo: i.repo, path: 'README.md' } },
      { title: 'Review the structure: strengths, risks, missing files (tests, CI, license, deploy config) and the 5 most valuable next steps.', agent: 'github' }] }
};

// ---------- Task engine: leased, resumable, slice-based (fits the free Worker limits) ----------
const logLine = m => new Date().toISOString().slice(11, 19) + ' ' + m;
async function runTask(env, id, uid) {
  env = { ...env, uid };
  const now = Date.now();
  const got = await Q(env, "UPDATE tasks SET lease=? WHERE id=? AND user_id=? AND status IN ('running','planning') AND (lease IS NULL OR lease<?)", now + 40000, id, uid, now).run();
  if (!got.meta.changes) return; // another invocation is working on it
  const t = await Q(env, 'SELECT * FROM tasks WHERE id=? AND user_id=?', id, uid).first();
  if (!t) return;
  let plan = JSON.parse(t.plan); const log = JSON.parse(t.log);
  const L = m => log.push(logLine(m)), Lonce = m => { if (!String(log[log.length - 1]).endsWith(m)) L(m); };
  const save = (status, result) => Q(env, 'UPDATE tasks SET status=?,plan=?,log=?,result=COALESCE(?,result),updated=? WHERE id=?', status, JSON.stringify(plan), JSON.stringify(log), result ?? null, Date.now(), id).run();
  const start = Date.now(), slice = +env.SLICE_MS || 20000; let did = 0;
  try {
    if (!plan.length) { L('Planning...'); plan = await makePlan(env, t.instruction, await askReadsOf(env, uid), t.agent); L(`Plan created with ${plan.length} steps`); await save('running'); }
    for (const [i, s] of plan.entries()) {
      if (s.status === 'done') continue;
      const cur = await Q(env, 'SELECT status FROM tasks WHERE id=?', id).first();
      if (!['running', 'planning'].includes(cur.status)) return;
      if (did && Date.now() - start > slice) { await save('running'); return; } // finish this slice; cron/UI continues it
      if (s.restricted) { s.status = 'blocked'; L(`Step ${i + 1} is Level 3 (restricted): JARVIS will not do this automatically. Please do it yourself.`); await save('failed'); return; }
      if (s.tool) {
        const T = TOOLS[s.tool];
        if (!s.resolved) { try { s.resolved = T.check(resolveArgs(s.args, plan)); s.preview = T.prev(s.resolved); } catch (e) { s.status = 'failed'; L(`Step ${i + 1} cannot run: ${e.message}`); throw e; } }
        if (s.status === 'waiting_device') {
          const c = await Q(env, 'SELECT status FROM android_cmds WHERE id=?', s.cmd).first();
          if (c && ['queued', 'sent'].includes(c.status)) { await Q(env, 'UPDATE tasks SET updated=? WHERE id=?', Date.now(), id).run(); return; }
          continue;
        }
        if (s.status === 'sleeping') { if (Date.now() < s.until) return; s.status = 'done'; s.output = `waited ${s.resolved.seconds}s`; L(`Step ${i + 1} done (wait finished)`); continue; }
        if (s.needs_approval && !s.approved) { s.status = 'waiting'; L(`Step ${i + 1} waits for your approval: ${s.preview.slice(0, 120)}`); await save('awaiting_approval'); return; }
        if (T.long && !env.cron) { Lonce(`Step ${i + 1} (${s.tool}) starts on the next one-minute tick`); await save('running'); return; }
        if (s.status === 'running' && T.level > 1 && !s.output) { s.status = 'failed'; L(`Step ${i + 1}: the outcome is unknown after an interruption. Check the service manually, then retry.`); throw new Error('Outcome of ' + s.tool + ' is unknown; nothing was repeated automatically'); }
        s.status = 'running'; L(`Step ${i + 1}: running ${s.tool}`); await save('running');
        if (s.tool === 'util.wait') { s.status = 'sleeping'; s.until = Date.now() + s.resolved.seconds * 1000; L(`Step ${i + 1}: waiting ${s.resolved.seconds}s`); await save('running'); return; }
        let r;
        for (let a = 0; a < 3; a++) { // safe retry: only Level 1 (read-only) tools, only for network/429/5xx errors
          try { r = await T.run({ env, uid, task: id }, s.resolved); }
          catch (e) { if (e.status) throw e; r = { ok: false, status: 0, data: { message: 'network error: ' + e.message } }; }
          if (r.ok || T.level > 1 || !(r.status === 0 || r.status === 429 || r.status >= 500)) break;
          L(`Step ${i + 1}: temporary error (HTTP ${r.status}), retry ${a + 1}`); await sleep(700 * (a + 1));
        }
        await audit(env, uid, `tool:${s.tool}:HTTP ${r.status}`);
        if (r.defer) { s.cmd = r.cmd; s.status = 'waiting_device'; L(`Step ${i + 1}: sent to your phone, waiting for it`); await save('running'); return; }
        s.output = `HTTP ${r.status}\n` + (r.text ?? brief(r.data)); if (r.verified !== undefined) s.verified = r.verified;
        if (!r.ok) { s.status = 'failed'; throw new Error(`${s.tool} failed with HTTP ${r.status}`); }
        s.status = 'done'; did++; L(`Step ${i + 1} done (HTTP ${r.status}${s.verified === true ? ', verified' : ''})`);
        continue;
      }
      if (s.needs_approval && !s.approved) { s.status = 'waiting'; L(`Step ${i + 1} needs your approval`); await save('awaiting_approval'); return; }
      s.status = 'running'; L(`Step ${i + 1} [${s.agent}]: ${s.title.slice(0, 80)}`); await save('running');
      let ctxTxt = '', budget = 14000; for (const x of plan) if (x.output && budget > 0) { const c = `- ${x.title}: ${x.output.slice(0, 6000)}`; ctxTxt += c + '\n'; budget -= c.length; }
      const msgs = [{ role: 'system', content: (await systemPrompt(env, uid, s.agent || t.agent)) + '\nYou are executing ONE step of a plan. You can only produce text (drafts, content, analysis). Do not claim to have sent, published, deployed, deleted or accessed anything.' },
        { role: 'user', content: `Overall task: ${t.instruction}\nResults of earlier steps:\n${ctxTxt || '(nothing)'}\nNow do this step: ${s.title}` }];
      try { s.output = await ai(env, msgs, 1500); } catch (e) { L(`Step ${i + 1}: AI error (${e.message}), retrying once`); await sleep(1500); s.output = await ai(env, msgs, 1500); }
      s.status = 'done'; did++; L(`Step ${i + 1} done`);
    }
    const acts = plan.filter(s => s.tool && s.status === 'done').map(s => `- ${s.tool}: ${s.preview} -> ${s.output.split('\n').slice(0, 2).join(' | ').slice(0, 220)}${s.verified === true ? ' (verified by read-back)' : ''}`);
    const report = await ai(env, [
      { role: 'system', content: BASE + '\nWrite a short final report of what was prepared. Do not claim any external action was performed: a verified list of real actions is appended separately.' },
      { role: 'user', content: `Task: ${t.instruction}\nResults:\n` + plan.map(s => `## ${s.title}\n${(s.output || '').slice(0, 900)}`).join('\n') }], 1200);
    L('Completed'); await save('done', report + '\n\nVerified actions performed on external services:\n' + (acts.join('\n') || '- none (text/drafts only)'));
  } catch (e) { L('Error: ' + e.message); await save('failed'); }
  finally { await Q(env, 'UPDATE tasks SET lease=NULL WHERE id=?', id).run(); }
}
async function failStepByCmd(env, taskId, cmdId, msg) {
  const t = await Q(env, 'SELECT plan,log FROM tasks WHERE id=?', taskId).first(); if (!t) return;
  const plan = JSON.parse(t.plan), log = JSON.parse(t.log), s = plan.find(x => x.cmd === cmdId); if (!s) return;
  s.status = 'failed'; s.output = msg; log.push(logLine(msg));
  await Q(env, "UPDATE tasks SET status=CASE WHEN status='running' THEN 'failed' ELSE status END,plan=?,log=? WHERE id=?", JSON.stringify(plan), JSON.stringify(log), taskId).run();
}
async function expireCmds(env) {
  const old = (await Q(env, "SELECT id,task_id FROM android_cmds WHERE status IN ('queued','sent') AND created<?", Date.now() - 10 * 60000).all()).results;
  for (const c of old) { await Q(env, "UPDATE android_cmds SET status='expired' WHERE id=?", c.id).run(); await failStepByCmd(env, c.task_id, c.id, 'Your phone did not answer within 10 minutes.'); }
}
async function resumeStale(env, ctx, uid, cron) {
  await expireCmds(env);
  const now = Date.now();
  const rows = (await Q(env, `SELECT id,user_id FROM tasks WHERE status IN ('running','planning') AND (lease IS NULL OR lease<?) ${uid ? 'AND user_id=?' : ''} ORDER BY id LIMIT 5`, ...(uid ? [now, uid] : [now])).all()).results;
  const job = Promise.all(rows.map(r => runTask(cron ? { ...env, cron: true } : env, r.id, r.user_id)));
  if (ctx) ctx.waitUntil(job); else await job;
}
const taskOut = t => ({ ...t, plan: JSON.parse(t.plan), log: JSON.parse(t.log) });
const lastKick = new Map();

// ---------- Router ----------
async function route(req, env, ctx, url, p) {
  const m = req.method;
  const body = async () => { try { return await req.json(); } catch { return {}; } };
  const ip = req.headers.get('cf-connecting-ip') || 'x';
  // Public beacon for background GPS apps (Traccar Client / OwnTracks). Secret per-device token; can only write THIS device's location.
  const bx = p.match(/^\/api\/beacon\/([\w-]{20,64})$/);
  if (bx) {
    const dev = await Q(env, 'SELECT id,history_consent FROM devices WHERE beacon_hash=?', await sha(bx[1])).first();
    if (!dev) throw err('Unknown or revoked tracking link.', 404);
    await limit(env, 'bc:' + dev.id, 120);
    let o = Object.fromEntries(url.searchParams);
    if (m === 'POST') { try { const ct = req.headers.get('content-type') || ''; o = { ...o, ...(ct.includes('json') ? await req.json() : Object.fromEntries(new URLSearchParams(await req.text()))) }; } catch { } }
    if (o._type && o._type !== 'location') return J([]);
    const lat = +o.lat, lng = +(o.lon ?? o.lng), bt = o.batt ?? o.battery;
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180) || o.lat == null) throw err('Invalid location.');
    const battery = bt != null && !isNaN(+bt) ? Math.min(1, Math.max(0, +bt / 100)) : null, ts = Date.now();
    const ops = [Q(env, 'UPDATE devices SET lat=?,lng=?,battery=?,updated=? WHERE id=?', lat, lng, battery, ts, dev.id)];
    if (dev.history_consent) ops.push(Q(env, 'INSERT INTO device_history(device_id,lat,lng,ts) VALUES(?,?,?,?)', dev.id, lat, lng, ts));
    await env.DB.batch(ops);
    return J([]);
  }
  // Public endpoints for the Termux companion on the owner's phone. The per-phone secret token is the credential.
  const an = p.match(/^\/api\/android\/(poll|result)$/);
  if (an && m === 'POST') {
    const tok = req.headers.get('x-node-token') || '';
    const node = tok ? await Q(env, 'SELECT id,user_id FROM android_nodes WHERE token_hash=?', await sha(tok)).first() : null;
    if (!node) throw err('Unknown phone companion token.', 401);
    await limit(env, 'an:' + node.id, 40);
    const b = await body();
    if (an[1] === 'poll') {
      await Q(env, 'UPDATE android_nodes SET last_seen=?,info=? WHERE id=?', Date.now(), JSON.stringify(b.info || {}).slice(0, 300), node.id).run();
      const rows = (await Q(env, "SELECT id,cmd,args,confirm FROM android_cmds WHERE node_id=? AND status='queued' ORDER BY id LIMIT 5", node.id).all()).results;
      for (const r of rows) await Q(env, "UPDATE android_cmds SET status='sent' WHERE id=?", r.id).run();
      return J({ cmds: rows.map(r => ({ id: r.id, cmd: r.cmd, args: JSON.parse(r.args), confirm: !!r.confirm })), interval: 8 });
    }
    const c = await Q(env, "SELECT id,task_id FROM android_cmds WHERE id=? AND node_id=? AND status IN ('sent','queued')", +b.id, node.id).first();
    if (!c) throw err('Unknown command.', 404);
    const ok = b.ok === true, out = String(b.output ?? '').slice(0, 4000);
    await Q(env, 'UPDATE android_cmds SET status=?,result=?,done=? WHERE id=?', ok ? 'done' : 'failed', out, Date.now(), c.id).run();
    await audit(env, node.user_id, `android:${ok ? 'ok' : 'failed'}:cmd${c.id}`);
    const t = await Q(env, 'SELECT plan,log FROM tasks WHERE id=?', c.task_id).first();
    if (t) {
      const plan = JSON.parse(t.plan), log = JSON.parse(t.log), s = plan.find(x => x.cmd === c.id);
      if (s) {
        s.output = (ok ? '' : 'FAILED: ') + (out || (ok ? 'done' : 'no details')); s.status = ok ? 'done' : 'failed'; log.push(logLine(`Phone answered: ${ok ? 'ok' : 'failed'}`));
        await Q(env, "UPDATE tasks SET plan=?,log=?,status=CASE WHEN status='running' THEN ? ELSE status END WHERE id=?", JSON.stringify(plan), JSON.stringify(log), ok ? 'running' : 'failed', c.task_id).run();
        if (ok) ctx.waitUntil(runTask(env, c.task_id, node.user_id));
      }
    }
    return J({ ok: true });
  }
  if (m !== 'GET' && !(req.headers.get('content-type') || '').includes('json')) throw err('JSON content-type required.', 415); // CSRF defence-in-depth

  if (m === 'POST' && (p === '/api/auth/register' || p === '/api/auth/login')) {
    await limit(env, 'auth:' + ip, 10);
    const { email, password, code } = await body();
    if (!/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 10) throw err('Enter a valid email and a password of at least 10 characters.');
    const e = email.toLowerCase();
    if (p.endsWith('register')) {
      if ((await Q(env, 'SELECT COUNT(*) n FROM users').first()).n > 0 && env.ALLOW_REGISTRATION !== '1') throw err('Registration is closed: this JARVIS is private to its owner.', 403);
      if (await Q(env, 'SELECT 1 FROM users WHERE email=?', e).first()) throw err('This email is already registered.', 409);
      const salt = rnd(16), it = Math.min(100000, +env.PBKDF2_ITER || 100000), first = (await Q(env, 'SELECT COUNT(*) n FROM users').first()).n === 0;
      const r = await Q(env, 'INSERT INTO users(email,pass_hash,salt,created,iter,role) VALUES(?,?,?,?,?,?)', e, await pbkdf2(password, salt, it), salt, Date.now(), it, first ? 'owner' : 'viewer').run();
      const uid = r.meta.last_row_id; await audit(env, uid, 'register');
      return J({ email: e }, 200, setCookie(url, await newSession(env, uid)));
    }
    const lk = 'fail:' + e;
    if (+(await env.KV.get(lk) || 0) >= 5) throw err('Too many wrong attempts. Locked for 15 minutes.', 429);
    const u = await Q(env, 'SELECT * FROM users WHERE email=?', e).first();
    const bad = async () => { await env.KV.put(lk, String(+(await env.KV.get(lk) || 0) + 1), { expirationTtl: 900 }); await audit(env, u?.id ?? null, 'login_failed'); throw err('Wrong email, password or code.', 401); };
    if (!u || (await pbkdf2(password, u.salt, u.iter || 100000)) !== u.pass_hash) return bad();
    if (u.totp_on) { if (!code) return J({ need_2fa: true }); if (!(await totpOk(env, u, code))) return bad(); }
    await env.KV.delete(lk);
    await audit(env, u.id, 'login');
    return J({ email: e }, 200, setCookie(url, await newSession(env, u.id)));
  }
  if (p === '/api/health') return J({ ok: true, ai: !!env.AI, db: !!env.DB, kv: !!env.KV });

  const user = await authUser(req, env);
  if (!user) throw err('Please sign in.', 401);
  const uid = user.id;
  env = { ...env, uid };
  const needOwner = () => { if (user.role !== 'owner') throw err('Only the owner can do this.', 403); };

  if (m === 'POST' && p === '/api/auth/logout') {
    await Q(env, 'DELETE FROM sessions WHERE token_hash=?', await sha(cookieOf(req, 'jv'))).run();
    return J({ ok: true }, 200, setCookie(url, '', 0));
  }
  if (m === 'GET' && p === '/api/me') return J(user);
  if (m === 'POST' && p === '/api/auth/logout-all') { await Q(env, 'DELETE FROM sessions WHERE user_id=?', uid).run(); await audit(env, uid, 'logout_all'); return J({ ok: true }, 200, setCookie(url, '', 0)); }
  if (m === 'POST' && p === '/api/auth/password') {
    const { old, next } = await body();
    if (!(await checkPw(env, uid, old))) throw err('Current password is wrong.', 401);
    if (String(next || '').length < 10) throw err('New password must be at least 10 characters.');
    const salt = rnd(16);
    const it = Math.min(100000, +env.PBKDF2_ITER || 100000); await Q(env, 'UPDATE users SET pass_hash=?,salt=?,iter=? WHERE id=?', await pbkdf2(next, salt, it), salt, it, uid).run();
    await Q(env, 'DELETE FROM sessions WHERE user_id=? AND token_hash!=?', uid, await sha(cookieOf(req, 'jv'))).run();
    await audit(env, uid, 'password_changed'); return J({ ok: true });
  }
  if (p === '/api/security' && m === 'GET') {
    const u = await Q(env, 'SELECT totp_on,ask_reads,provider,gemini_model,gemini_memory FROM users WHERE id=?', uid).first();
    return J({ two_factor: !!u.totp_on, ask_reads: u.ask_reads !== 0, vault_ready: !!env.VAULT_KEY, registration_open: env.ALLOW_REGISTRATION === '1', role: user.role, provider: u.provider || 'workersai', gemini_model: u.gemini_model || env.GEMINI_MODEL || 'gemini-flash-latest', gemini_memory: !!u.gemini_memory, has_gemini: !!(await Q(env, 'SELECT 1 FROM secrets WHERE user_id=? AND name=?', uid, 'gemini').first()) });
  }
  if (p === '/api/security' && m === 'PUT') {
    needOwner();
    const b = await body(), sets = [], vals = [];
    if ('ask_reads' in b) { sets.push('ask_reads=?'); vals.push(b.ask_reads ? 1 : 0); }
    if ('provider' in b) { if (!['workersai', 'auto', 'gemini'].includes(b.provider)) throw err('Unknown AI provider.'); sets.push('provider=?'); vals.push(b.provider); }
    if ('gemini_model' in b) { const mm = String(b.gemini_model || '').trim(); if (mm && !/^[\w.-]{1,60}$/.test(mm)) throw err('Invalid model name.'); sets.push('gemini_model=?'); vals.push(mm || null); }
    if ('gemini_memory' in b) { sets.push('gemini_memory=?'); vals.push(b.gemini_memory ? 1 : 0); }
    if (sets.length) await Q(env, `UPDATE users SET ${sets.join(',')} WHERE id=?`, ...vals, uid).run();
    await audit(env, uid, 'settings:' + Object.keys(b).join(',')); return J({ ok: true });
  }
  if (p === '/api/audit' && m === 'GET') return J({ items: (await Q(env, 'SELECT action,ts FROM audit WHERE user_id=? ORDER BY id DESC LIMIT ?', uid, Math.min(500, Math.max(1, +url.searchParams.get('limit') || 60))).all()).results });
  if (p === '/api/2fa/setup' && m === 'POST') {
    const sec = b32enc(crypto.getRandomValues(new Uint8Array(20)));
    await Q(env, 'UPDATE users SET totp_secret=?,totp_on=0 WHERE id=?', await seal(env, sec), uid).run();
    return J({ secret: sec, uri: `otpauth://totp/JARVIS:${encodeURIComponent(user.email)}?secret=${sec}&issuer=JARVIS` });
  }
  if (p === '/api/2fa/enable' && m === 'POST') {
    const { code } = await body(), u = await Q(env, 'SELECT * FROM users WHERE id=?', uid).first();
    if (!u.totp_secret || !(await totpOk(env, u, code))) throw err('That code is not correct. Check the time on your phone and try again.', 400);
    await Q(env, 'UPDATE users SET totp_on=1 WHERE id=?', uid).run(); await audit(env, uid, '2fa_enabled'); return J({ ok: true });
  }
  if (p === '/api/2fa/disable' && m === 'POST') {
    const { password, code } = await body(), u = await checkPw(env, uid, password);
    if (!u || !u.totp_on || !(await totpOk(env, u, code))) throw err('Password or code is wrong.', 401);
    await Q(env, 'UPDATE users SET totp_on=0,totp_secret=NULL WHERE id=?', uid).run(); await audit(env, uid, '2fa_disabled'); return J({ ok: true });
  }

  // vault: encrypted connection secrets (write-only: values are never returned)
  if (p === '/api/vault' && m === 'GET') return J({ ready: !!env.VAULT_KEY, items: (await Q(env, 'SELECT name,updated FROM secrets WHERE user_id=?', uid).all()).results });
  if (p === '/api/vault' && m === 'PUT') {
    needOwner();
    const { name, value } = await body();
    if (!/^(github|cloudflare|cloudflare_account|render|gemini|browser_url|browser_secret|hook:[a-z0-9_-]{1,30})$/.test(name || '')) throw err('Unknown connection name.');
    if (typeof value !== 'string' || value.length < 4 || value.length > 600) throw err('Invalid value.');
    if (name.startsWith('hook:') && !HOOK_OK.test(value)) throw err('Only Render or Cloudflare Pages deploy-hook URLs are allowed.');
    if (name === 'browser_url' && !/^https:\/\/[\w.-]+(:\d+)?(\/[\w./-]*)?$/.test(value)) throw err('The browser runtime URL must start with https://');
    await Q(env, 'INSERT OR REPLACE INTO secrets(user_id,name,ct,updated) VALUES(?,?,?,?)', uid, name, await seal(env, value), Date.now()).run();
    await audit(env, uid, 'vault_set:' + name); return J({ ok: true });
  }
  const vx = p.match(/^\/api\/vault\/([\w:%-]+)$/);
  if (vx && m === 'DELETE') { needOwner(); await Q(env, 'DELETE FROM secrets WHERE user_id=? AND name=?', uid, decodeURIComponent(vx[1])).run(); await audit(env, uid, 'vault_remove:' + decodeURIComponent(vx[1])); return J({ ok: true }); }
  if (p === '/api/tools' && m === 'GET') return J({ tools: Object.entries(TOOLS).map(([name, t]) => ({ name, risk: t.risk, level: t.level, agent: t.agent, doc: t.doc, args: t.args })) });
  if (p === '/api/tasks/tool' && m === 'POST') {
    await limit(env, 'tool:' + uid, +env.TOOL_RATE || 30);
    const { tool, args = {} } = await body(), T = TOOLS[tool];
    if (!T) throw err('Unknown tool.');
    if (T.level > 1) needOwner();
    const resolved = T.check(args), plan = [{ title: T.doc, agent: T.agent, level: T.level, tool, args, resolved, preview: T.prev(resolved), needs_approval: T.level > 1 || await askReadsOf(env, uid), status: 'pending' }];
    const r = await Q(env, 'INSERT INTO tasks(user_id,agent,instruction,status,plan,log,created) VALUES(?,?,?,?,?,?,?)', uid, 'automation', 'Tool: ' + tool, 'running', JSON.stringify(plan), JSON.stringify(['Created']), Date.now()).run();
    ctx.waitUntil(runTask(env, r.meta.last_row_id, uid)); return J({ id: r.meta.last_row_id });
  }

  if (m === 'POST' && p === '/api/chat') {
    await limit(env, 'ai:' + uid, +env.AI_RATE || 20);
    const { message, agent: ag = 'auto', reply_lang, model } = await body();
    const agent = ag === 'auto' ? routeAgent(message || '') : ag;
    if (!message || message.length > 12000) throw err('Message is empty or too long.');
    const hist = (await Q(env, 'SELECT role,content FROM messages WHERE user_id=? ORDER BY id DESC LIMIT 8', uid).all()).results.reverse();
    const reply = await ai(env, [{ role: 'system', content: await systemPrompt(env, uid, agent, reply_lang) }, ...hist.map(h => ({ role: h.role, content: h.content.slice(0, 2000) })), { role: 'user', content: message }], 1500, model);
    const ts = Date.now();
    await env.DB.batch([
      Q(env, 'INSERT INTO messages(user_id,role,content,agent,ts) VALUES(?,?,?,?,?)', uid, 'user', message.slice(0, 4000), agent, ts),
      Q(env, 'INSERT INTO messages(user_id,role,content,agent,ts) VALUES(?,?,?,?,?)', uid, 'assistant', reply, agent, ts + 1)]);
    return J({ reply, agent });
  }
  if (m === 'POST' && p === '/api/generate') { // one-shot (MCQs, notes, code actions); not saved to history
    await limit(env, 'ai:' + uid, +env.AI_RATE || 20);
    const { prompt, agent = 'assistant', reply_lang, model } = await body();
    if (!prompt || prompt.length > 12000) throw err('Prompt is empty or too long.');
    return J({ text: await ai(env, [{ role: 'system', content: await systemPrompt(env, uid, agent, reply_lang) }, { role: 'user', content: prompt }], 1800, model) });
  }
  if (m === 'DELETE' && p === '/api/messages') { await Q(env, 'DELETE FROM messages WHERE user_id=?', uid).run(); return J({ ok: true }); }

  // tasks
  if (p === '/api/tasks' && m === 'POST') {
    await limit(env, 'ai:' + uid, +env.AI_RATE || 20);
    const { instruction, agent: ag = 'auto' } = await body();
    const agent = ag === 'auto' ? routeAgent(instruction || '') : ag;
    if (!instruction || instruction.length > 2000) throw err('Describe the task (max 2000 characters).');
    const r = await Q(env, 'INSERT INTO tasks(user_id,agent,instruction,status,plan,log,created) VALUES(?,?,?,?,?,?,?)', uid, agent, instruction, 'planning', '[]', JSON.stringify([logLine('Task received')]), Date.now()).run();
    ctx.waitUntil(runTask(env, r.meta.last_row_id, uid)); // planning happens inside the task engine
    return J({ id: r.meta.last_row_id });
  }
  if (p === '/api/tasks' && m === 'GET') {
    const gap = env.KICK_MS != null ? +env.KICK_MS : 8000;
    if (Date.now() - (lastKick.get(uid) || 0) >= gap) { lastKick.set(uid, Date.now()); await resumeStale(env, ctx, uid, false); }
    return J({ tasks: (await Q(env, 'SELECT * FROM tasks WHERE user_id=? ORDER BY id DESC LIMIT 30', uid).all()).results.map(taskOut) });
  }
  let x = p.match(/^\/api\/tasks\/(\d+)\/(approve|cancel|retry)$/);
  if (x && m === 'POST') {
    const id = +x[1];
    const t = await Q(env, 'SELECT * FROM tasks WHERE id=? AND user_id=?', id, uid).first();
    if (!t) throw err('Task not found.', 404);
    const plan = JSON.parse(t.plan);
    if (x[2] === 'cancel') { await Q(env, 'UPDATE tasks SET status=? WHERE id=?', 'cancelled', id).run(); await audit(env, uid, 'task_cancel:' + id); return J({ ok: true }); }
    if (x[2] === 'approve') { needOwner(); const s = plan.find(s => s.status === 'waiting'); if (!s) throw err('Nothing is waiting for approval.'); s.approved = true; s.status = 'pending'; await audit(env, uid, 'task_approve:' + id + ':' + (s.preview || s.title).slice(0, 100)); }
    if (x[2] === 'retry') plan.forEach(s => { if (s.status !== 'done') { s.status = 'pending'; if (s.tool) { s.approved = false; delete s.resolved; } } });
    await Q(env, 'UPDATE tasks SET status=?,plan=? WHERE id=?', 'running', JSON.stringify(plan), id).run();
    ctx.waitUntil(runTask(env, id, uid));
    return J({ ok: true });
  }
  if (p === '/api/tasks' && m === 'DELETE') { await Q(env, 'DELETE FROM tasks WHERE user_id=?', uid).run(); return J({ ok: true }); }

  // memory
  if (p === '/api/memory' && m === 'GET') return J({ items: (await Q(env, 'SELECT id,k,v FROM memory WHERE user_id=? ORDER BY id DESC', uid).all()).results });
  if (p === '/api/memory' && m === 'POST') {
    const { key, value } = await body(); if (!key || !value) throw err('Key and value are required.');
    await Q(env, 'INSERT INTO memory(user_id,k,v,ts) VALUES(?,?,?,?)', uid, key.slice(0, 80), value.slice(0, 500), Date.now()).run(); return J({ ok: true });
  }
  x = p.match(/^\/api\/memory\/(\d+)$/);
  if (x && m === 'PUT') { const { key, value } = await body(); await Q(env, 'UPDATE memory SET k=?,v=? WHERE id=? AND user_id=?', String(key).slice(0, 80), String(value).slice(0, 500), +x[1], uid).run(); return J({ ok: true }); }
  if (x && m === 'DELETE') { await Q(env, 'DELETE FROM memory WHERE id=? AND user_id=?', +x[1], uid).run(); return J({ ok: true }); }

  // devices (only the user's own devices; location only from consented reports)
  if (p === '/api/devices' && m === 'GET') return J({ devices: (await Q(env, 'SELECT id,name,phone,imei,model,lat,lng,battery,updated,history_consent,beacon_hash IS NOT NULL AS beacon FROM devices WHERE user_id=?', uid).all()).results });
  if (p === '/api/devices' && m === 'POST') {
    const d = await body(); if (!d.name) throw err('Device name is required.');
    await Q(env, 'INSERT INTO devices(user_id,name,phone,imei,model,history_consent) VALUES(?,?,?,?,?,?)', uid, d.name.slice(0, 60), (d.phone || '').replace(/[^\d+]/g, '').slice(0, 20), (d.imei || '').replace(/\D/g, '').slice(0, 17), (d.model || '').slice(0, 60), d.history_consent ? 1 : 0).run();
    await audit(env, uid, 'device_register'); return J({ ok: true });
  }
  if (p === '/api/devices/lookup' && m === 'GET') {
    const by = url.searchParams.get('by') === 'imei' ? 'imei' : 'phone';
    const v = (url.searchParams.get('value') || '').replace(by === 'imei' ? /\D/g : /[^\d+]/g, '');
    if (!v) throw err('Enter a value to look up.');
    const d = await Q(env, `SELECT id,name,model,lat,lng,battery,updated FROM devices WHERE user_id=? AND ${by}=?`, uid, v).first();
    await audit(env, uid, 'device_lookup:' + by);
    return J({ device: d || null, note: 'Only devices registered in your account are searched. Live tracking is not possible from a number or IMEI.' });
  }
  x = p.match(/^\/api\/devices\/(\d+)(?:\/(location|history|beacon))?$/);
  if (x) {
    const id = +x[1];
    const d = await Q(env, 'SELECT * FROM devices WHERE id=? AND user_id=?', id, uid).first();
    if (!d) throw err('Device not found.', 404);
    if (x[2] === 'beacon' && m === 'POST') { const tok = rnd(32); await Q(env, 'UPDATE devices SET beacon_hash=? WHERE id=?', await sha(tok), id).run(); await audit(env, uid, 'beacon_created:' + id); return J({ token: tok }); }
    if (x[2] === 'beacon' && m === 'DELETE') { await Q(env, 'UPDATE devices SET beacon_hash=NULL WHERE id=?', id).run(); await audit(env, uid, 'beacon_revoked:' + id); return J({ ok: true }); }
    if (m === 'DELETE' && !x[2]) { await env.DB.batch([Q(env, 'DELETE FROM device_history WHERE device_id=?', id), Q(env, 'DELETE FROM devices WHERE id=?', id)]); return J({ ok: true }); }
    if (m === 'POST' && x[2] === 'location') {
      const { lat, lng, battery } = await body();
      if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw err('Invalid coordinates.');
      const ts = Date.now();
      const ops = [Q(env, 'UPDATE devices SET lat=?,lng=?,battery=?,updated=? WHERE id=?', lat, lng, battery ?? null, ts, id)];
      if (d.history_consent) ops.push(Q(env, 'INSERT INTO device_history(device_id,lat,lng,ts) VALUES(?,?,?,?)', id, lat, lng, ts));
      await env.DB.batch(ops); await audit(env, uid, 'device_location_shared:' + id); return J({ ok: true });
    }
    if (m === 'GET' && x[2] === 'history') return J({ history: d.history_consent ? (await Q(env, 'SELECT lat,lng,ts FROM device_history WHERE device_id=? ORDER BY ts DESC LIMIT 50', id).all()).results : [] });
  }

  // plugins / skills
  if (p === '/api/plugins' && m === 'GET') return J({ plugins: (await Q(env, 'SELECT id,name,description,prompt,enabled FROM plugins WHERE user_id=?', uid).all()).results });
  if (p === '/api/plugins' && m === 'POST') {
    const { name, description = '', prompt } = await body(); if (!name || !prompt) throw err('Name and instructions are required.');
    await Q(env, 'INSERT INTO plugins(user_id,name,description,prompt,enabled) VALUES(?,?,?,?,1)', uid, name.slice(0, 60), description.slice(0, 200), prompt.slice(0, 1500)).run(); return J({ ok: true });
  }
  x = p.match(/^\/api\/plugins\/(\d+)$/);
  if (x && m === 'PUT') { const { enabled } = await body(); await Q(env, 'UPDATE plugins SET enabled=? WHERE id=? AND user_id=?', enabled ? 1 : 0, +x[1], uid).run(); return J({ ok: true }); }
  if (x && m === 'DELETE') { await Q(env, 'DELETE FROM plugins WHERE id=? AND user_id=?', +x[1], uid).run(); return J({ ok: true }); }

  // export / account
  // ----- v5: files, Android companion, playbooks, activity, permissions, translate, provider test -----
  if (p === '/api/files' && m === 'GET') return J({ files: (await Q(env, 'SELECT id,name,mime,size,created FROM files WHERE user_id=? ORDER BY id DESC', uid).all()).results });
  if (p === '/api/files' && m === 'POST') {
    const { name, mime = 'application/octet-stream', b64: data } = await body();
    if (!/^[\w.\- ]{1,80}$/.test(name || '') || typeof data !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(data)) throw err('Invalid file.');
    const id = await saveFile(env, uid, name, String(mime), data); await audit(env, uid, 'file_upload:' + id); return J({ id });
  }
  const fx = p.match(/^\/api\/files\/(\d+)$/);
  if (fx && m === 'GET') { const f = await Q(env, 'SELECT name,mime,size,data FROM files WHERE id=? AND user_id=?', +fx[1], uid).first(); if (!f) throw err('File not found.', 404); return J({ name: f.name, mime: f.mime, size: f.size, b64: f.data }); }
  if (fx && m === 'DELETE') { await Q(env, 'DELETE FROM files WHERE id=? AND user_id=?', +fx[1], uid).run(); await audit(env, uid, 'file_delete:' + fx[1]); return J({ ok: true }); }

  if (p === '/api/android/nodes' && m === 'GET') return J({ nodes: (await Q(env, 'SELECT id,name,last_seen,info FROM android_nodes WHERE user_id=?', uid).all()).results.map(n => ({ ...n, online: Date.now() - n.last_seen < 3 * 60000 })) });
  if (p === '/api/android/nodes' && m === 'POST') {
    needOwner(); const { name } = await body(), tok = rnd(40);
    const r = await Q(env, 'INSERT INTO android_nodes(user_id,name,token_hash,last_seen) VALUES(?,?,?,0)', uid, String(name || 'My phone').slice(0, 40), await sha(tok)).run();
    await audit(env, uid, 'android_node_created'); return J({ id: r.meta.last_row_id, token: tok });
  }
  const ax = p.match(/^\/api\/android\/nodes\/(\d+)$/);
  if (ax && m === 'DELETE') { needOwner(); await Q(env, 'DELETE FROM android_nodes WHERE id=? AND user_id=?', +ax[1], uid).run(); await audit(env, uid, 'android_node_removed'); return J({ ok: true }); }

  if (p === '/api/playbooks' && m === 'GET') return J({ playbooks: Object.entries(PLAYBOOKS).map(([id, b]) => ({ id, title: b.title, inputs: b.inputs })) });
  const pb = p.match(/^\/api\/playbooks\/(\w+)$/);
  if (pb && m === 'POST') {
    needOwner(); await limit(env, 'tool:' + uid, +env.TOOL_RATE || 30);
    const B = PLAYBOOKS[pb[1]]; if (!B) throw err('Unknown playbook.', 404);
    const inputs = B.check((await body()).inputs || {}), askReads = await askReadsOf(env, uid);
    const plan = B.build(inputs).map(st => normStep(st, askReads, 'assistant'));
    const r = await Q(env, 'INSERT INTO tasks(user_id,agent,instruction,status,plan,log,created) VALUES(?,?,?,?,?,?,?)', uid, 'automation', 'Playbook: ' + B.title, 'running', JSON.stringify(plan), JSON.stringify([logLine('Playbook started with ' + plan.length + ' steps')]), Date.now()).run();
    await audit(env, uid, 'playbook:' + pb[1]); ctx.waitUntil(runTask(env, r.meta.last_row_id, uid)); return J({ id: r.meta.last_row_id });
  }

  if (p === '/api/activity' && m === 'GET') {
    const list = ['orchestrator', 'assistant', 'github', 'bolt', 'browser', 'android', 'website', 'coding', 'files', 'research', 'translate', 'automation', 'study', 'writing', 'recovery'];
    const state = Object.fromEntries(list.map(a => [a, { state: 'idle' }])), recent = [];
    const rows = (await Q(env, 'SELECT id,instruction,status,plan FROM tasks WHERE user_id=? ORDER BY id DESC LIMIT 15', uid).all()).results;
    for (const t of rows) {
      const live = ['running', 'planning'].includes(t.status);
      if (live || t.status === 'awaiting_approval') state.orchestrator = { state: t.status === 'awaiting_approval' ? 'waiting' : 'busy', task: t.id };
      JSON.parse(t.plan).forEach((s, i) => {
        const ag = s.agent && state[s.agent] ? s.agent : 'assistant';
        recent.push({ task: t.id, title: t.instruction.slice(0, 60), step: i + 1, agent: ag, tool: s.tool || null, status: s.status, level: s.level || 1 });
        if (live && ['running', 'waiting_device', 'sleeping'].includes(s.status)) state[ag] = { state: 'busy', task: t.id };
        else if (t.status === 'awaiting_approval' && s.status === 'waiting') state[ag] = { state: 'waiting', task: t.id };
      });
    }
    const nodes = (await Q(env, 'SELECT last_seen FROM android_nodes WHERE user_id=?', uid).all()).results;
    state.android.online = nodes.some(n => Date.now() - n.last_seen < 3 * 60000);
    return J({ agents: state, recent: recent.slice(0, 40) });
  }
  if (p === '/api/permissions' && m === 'GET') {
    const by = l => Object.entries(TOOLS).filter(([, t]) => t.level === l).map(([n]) => n);
    return J({ role: user.role, levels: [
      { level: 1, name: 'Safe automation', desc: 'Reading, research, code analysis and reversible actions. With "ask before every action" ON (default) you still approve each one.', tools: by(1) },
      { level: 2, name: 'Approval required', desc: 'Anything that changes something outside JARVIS: GitHub commits/branches/PRs, deploys, browser actions, phone actions that read private data, deleting files. You see the exact request first.', tools: by(2) },
      { level: 3, name: 'Restricted', desc: 'Payments, password changes, account deletion, bypassing CAPTCHA/MFA/paywalls or other security. No tool exists for these and JARVIS stops the task and asks you to do it yourself.', tools: [], examples: ['pay a bill', 'send money', 'change a password', 'delete an account', 'solve a CAPTCHA', 'enter an OTP'] }],
      cost_policy: 'Everything JARVIS calls is free-tier. Gemini (if you enable it) uses YOUR key; Google may use free-tier prompts to improve its products. JARVIS never enables paid features; if a service asks for payment, it stops and tells you.' });
  }
  if (p === '/api/translate' && m === 'POST') {
    await limit(env, 'ai:' + uid, +env.AI_RATE || 20);
    const { text, to, model } = await body();
    if (!text || text.length > 6000 || !LANGS[to]) throw err('Give text (max 6000 characters) and a target language code.');
    return J({ text: await ai(env, [{ role: 'system', content: (await systemPrompt(env, uid, 'translate', 'auto')) + `\nTranslate the user's text into ${LANGS[to]}. Output ONLY the translation.` }, { role: 'user', content: text }], 1800, model) });
  }
  if (p === '/api/ai/test' && m === 'POST') {
    await limit(env, 'ai:' + uid, +env.AI_RATE || 20); const pr = await providerOf(env, uid);
    try { return J({ ok: true, provider: pr.p, text: (await ai(env, [{ role: 'system', content: 'Reply with exactly: OK' }, { role: 'user', content: 'ping' }], 20)).slice(0, 60) }); }
    catch (e) { return J({ ok: false, provider: pr.p, error: e.message }); }
  }
  if (p === '/api/usage' && m === 'GET') {
    const c = async t => (await Q(env, `SELECT COUNT(*) n FROM ${t} WHERE user_id=?`, uid).first()).n;
    return J({ ai_calls_today: +(await env.KV.get(`use:${uid}:${new Date().toISOString().slice(0, 10)}`) || 0), messages: await c('messages'), tasks: await c('tasks'), memory: await c('memory'), devices: await c('devices'), plugins: await c('plugins'), limits: { ai_per_minute: 20 } });
  }
  if (p === '/api/export' && m === 'GET') {
    const g = async (t, c = '*') => (await Q(env, `SELECT ${c} FROM ${t} WHERE user_id=?`, uid).all()).results;
    return J({ email: user.email, memory: await g('memory'), tasks: await g('tasks'), messages: await g('messages'), devices: await g('devices'), plugins: await g('plugins'), audit: await g('audit') });
  }
  if (p === '/api/account' && m === 'DELETE') {
    await env.DB.batch(['memory', 'tasks', 'messages', 'plugins', 'audit', 'sessions', 'secrets', 'files', 'android_cmds', 'android_nodes'].map(t => Q(env, `DELETE FROM ${t} WHERE user_id=?`, uid))
      .concat([Q(env, 'DELETE FROM device_history WHERE device_id IN (SELECT id FROM devices WHERE user_id=?)', uid), Q(env, 'DELETE FROM devices WHERE user_id=?', uid), Q(env, 'DELETE FROM users WHERE id=?', uid)]));
    return J({ ok: true });
  }
  throw err('Not found.', 404);
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req);
    let res; try { res = await route(req, env, ctx, url, url.pathname); } catch (e) { res = J({ error: e.message || 'Server error' }, e.status || 500); }
    const h = new Headers(res.headers); h.set('cache-control', 'no-store'); h.set('x-content-type-options', 'nosniff'); h.set('referrer-policy', 'no-referrer');
    return new Response(res.body, { status: res.status, headers: h });
  },
  // Cron (every minute): resumes unfinished tasks, runs browser steps (15-minute wall time), expires unanswered phone commands
  async scheduled(event, env, ctx) { ctx.waitUntil(resumeStale(env, null, null, true)); }
};
