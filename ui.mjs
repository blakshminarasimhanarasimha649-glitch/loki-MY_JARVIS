import { spawn, execSync } from 'node:child_process';
import fs0 from 'node:fs';
// Starts its own local Worker (real D1/KV, stubbed AI/GitHub/runtime) unless JARVIS_UI_EXTERNAL=1.
let _srv; const stop = () => { try { _srv?.kill('SIGTERM'); execSync('pkill -x workerd'); } catch { } };
if (!process.env.JARVIS_UI_EXTERNAL) {
  fs0.rmSync('.wrangler/state', { recursive: true, force: true });
  execSync('npx wrangler d1 migrations apply jarvis-db --local -c wrangler.test.toml', { stdio: 'ignore' });
  _srv = spawn('npx', ['wrangler', 'dev', '-c', 'wrangler.test.toml', '--local', '--port', '8799', '--var', 'VAULT_KEY:ui-test-key', '--test-scheduled'], { stdio: 'ignore' });
  process.on('exit', stop);
  for (let i = 0; i < 90; i++) { try { if ((await fetch('http://localhost:8799/api/health')).ok) break; } catch { } await new Promise(r => setTimeout(r, 1000)); }
}
import { JSDOM, VirtualConsole } from 'jsdom';
import fs from 'fs';
const BASE = 'http://localhost:8799', P = new URL('../public/', import.meta.url).pathname;
const errors = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errors.push('jsdomError: ' + e.message)); vc.on('error', e => errors.push('console.error: ' + e));
let html = fs.readFileSync(P + 'index.html', 'utf8').replace(/<script[^>]*><\/script>/g, '');
const dom = new JSDOM(html, { url: BASE + '/', runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
const w = dom.window, d = w.document;
const jar = {};
w.fetch = async (u, o = {}) => { const r = await fetch(BASE + u, { ...o, headers: { ...(o.headers || {}), cookie: Object.entries(jar).map(([k, v]) => k + '=' + v).join('; ') } });
  for (const c of r.headers.getSetCookie?.() || []) { const [kv] = c.split(';'); const [k, v] = kv.split('='); if (/Max-Age=0/i.test(c)) delete jar[k]; else jar[k] = v; }
  return r; };
w.HTMLAnchorElement.prototype.click = function () { w.__dl = this.download; }; w.confirm = () => true; w.prompt = () => 'extra.css'; w.alert = () => { };
w.speechSynthesis = { getVoices: () => [], cancel() { }, speak() { } }; w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => { };
w.addEventListener('error', e => errors.push('window.onerror: ' + e.message)); w.addEventListener('unhandledrejection', e => errors.push('unhandled: ' + e.reason));
w.eval(fs.readFileSync(P + 'app.js', 'utf8'));
const $ = s => d.querySelector(s), $$ = s => [...d.querySelectorAll(s)];
const click = el => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const wait = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 100)); } return null; };
let pass = 0, fail = 0; const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n); };

ok('auth overlay shown when signed out', $('#auth').classList.contains('on'));
$('#email').value = 'ui@test.com'; $('#pass').value = 'password123'; click($('#regBtn'));
ok('register hides overlay', await wait(() => !$('#auth').classList.contains('on')));
ok('session cookie set, not in localStorage', !!jar.jv && !w.localStorage.getItem('jv_t'));
ok('agent select has Auto + 14 agents', $$('#agent option').length === 15 && $('#agent').value === 'auto');
ok('Telugu UI labels', (w.document.documentElement.lang === 'te') && $('#nav [data-view=ask]').textContent.includes('జార్విస్'));

$('#msg').value = 'debug my python code'; click($('#sendBtn'));
const ai = await wait(() => $$('#v-ask .msg.ai')[0]);
ok('chat reply rendered with auto-routed agent label', !!ai && ai.textContent.includes('Coding & Debugging') && ai.textContent.includes('STUB'));
$('#msg').value = 'నా ఫోన్ పోయింది'; click($('#sendBtn'));
ok('Telugu lost-phone intent -> Device Recovery Guide', !!(await wait(() => $$('#v-ask .msg.ai')[1]?.textContent.includes('Device Recovery'))));

click($('#nav [data-view=agents]')); $('#taskText').value = 'Prepare revision plan and email it'; click($('#taskGo'));
ok('task appears and awaits approval', !!(await wait(() => $('#tasks').textContent.includes('Waiting for approval'))));
click($('#tasks [data-a=approve]'));
ok('task completes after approval + final report', !!(await wait(() => { click($('#nav [data-view=agents]')); return $('#tasks').textContent.includes('Final report'); })));

click($('#nav [data-view=memory]')); $('#mKey').value = 'Language'; $('#mVal').value = 'Telugu'; click($('#mAdd'));
ok('memory add + list', !!(await wait(() => $('#memList input[data-mk]'))));
click($('#memList [data-md]')); ok('memory delete', !!(await wait(() => $('#memList').textContent.includes('Nothing remembered'))));

click($('#nav [data-view=plugins]')); await wait(() => $('#catalog [data-inst]')); click($('#catalog [data-inst]'));
ok('plugin install adds agent to selector', !!(await wait(() => [...$$('#agent option')].some(o => o.textContent.includes('Anatomy Mnemonics')))));

click($('#nav [data-view=study]')); $('#topic').value = 'Shoulder'; click($('[data-study=mcq]'));
const q = await wait(() => $('#studyOut .mcq'));
ok('MCQ quiz renders', !!q); click($('#studyOut .mcq button[data-j="0"]'));
ok('MCQ marks correct + records performance', $('#studyOut .mcq button.right') && /1\/1/.test($('#perf').textContent));

click($('#nav [data-view=coding]'));
$('#editor').value = '<!-- note --><div class="a">hi</div>'; $('#editor').dispatchEvent(new w.Event('input'));
const h = $('#hl code').innerHTML;
ok('syntax highlighting on index.html (tags/strings/comments)', ['tk', 'ts', 'tc'].every(c => h.includes('class="' + c + '"')) && !h.includes('<div'));
click($('#saveFile')); click($('#newFile')); ok('new file added', [...$$('#fileSel option')].some(o => o.textContent === 'extra.css'));
$('[data-code=debug]').dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
ok('AI debug output', !!(await wait(() => $('#codeOut').textContent.includes('STUB'))));
$('#editor').value = '{"a": [1, true, "x"]}'; w.eval("0"); 

click($('#nav [data-view=recovery]')); $('#dName').value = 'My Phone'; $('#dPhone').value = '+91 98765 43210'; $('#dImei').value = '356938035643809'; click($('#dAdd'));
ok('device registered', !!(await wait(() => $('#devices').textContent.includes('My Phone'))));
$('#lkBy').value = 'phone'; $('#lkVal').value = '+919876543210'; click($('#lkGo'));
ok('lookup finds own device, never claims live tracking', !!(await wait(() => $('#lkOut').textContent.includes('My Phone') && $('#lkOut').textContent.includes('Live tracking is not possible'))));


click($('#nav [data-view=connect]'));
ok('Connections tab lists 7 connections (GitHub, Cloudflare, Render, Gemini, browser runtime…) + tool picker', !!(await wait(() => $$('#vaultList [data-vs]').length === 7 && $$('#toolSel option').length >= 10)));
$('[data-vin=github]').value = 'ghp_UITESTTOKEN999'; click($('[data-vs=github]'));
ok('saving a token marks it connected, field cleared (write-only)', !!(await wait(() => $('#vaultList').textContent.includes('connected'))) && !d.documentElement.innerHTML.includes('ghp_UITESTTOKEN999'));
$('#toolSel').value = 'github.list_repos'; $('#toolSel').dispatchEvent(new w.Event('change')); click($('#toolRun'));
ok('action waits for approval and shows the exact request', !!(await wait(() => $('#connTasks').textContent.includes('Waiting for approval') && $('#connTasks').textContent.includes('GET api.github.com/user/repos'))));
click($('#connTasks [data-a=approve]'));
ok('approved action completes with verified report', !!(await wait(() => { click($('#nav [data-view=connect]')); return $('#connTasks').textContent.includes('Verified actions'); })));

click($('#nav [data-view=agents]'));
ok('Playbooks panel lists the 4 workflows', !!(await wait(() => $$('#playbooks [data-pbrun]').length === 4)));
$('[data-pb="fix_build"][data-k="repo"]').value = 'me/site'; $('[data-pb="fix_build"][data-k="file"]').value = 'app.js'; click($('[data-pbrun=fix_build]'));
ok('playbook creates a task that reaches "Waiting for approval"', !!(await wait(() => { click($('#nav [data-view=agents]')); return $('#tasks').textContent.includes('Waiting for approval'); })));
ok('task view shows agent badge, permission level and the exact request', $('#tasks').textContent.includes('GitHub Agent') && /L1/.test($('#tasks').textContent) && $('#tasks').textContent.includes('me/site/actions/runs'));
click($('#tasks [data-a=cancel]'));
$('#boltIdea').value = 'a quiz app for BPT students'; click($('#boltGo'));
ok('Bolt Studio prepares a prompt (text only, no fake control of Bolt)', !!(await wait(() => { click($('#nav [data-view=agents]')); const t = $('#tasks').textContent; return t.includes('Bolt.new') && t.includes('Completed') && t.includes('none (text/drafts only)'); })));
click($('#nav [data-view=activity]'));
ok('Agent Activity shows all 15 agents incl. the central brain', !!(await wait(() => $$('#agentGrid .ag').length === 15 && $('#agentGrid').textContent.includes('Central brain'))));
click($('#nav [data-view=files]'));
const fi = $('#fileUp'); Object.defineProperty(fi, 'files', { value: [new w.File(['hello notes'], 'notes.txt', { type: 'text/plain' })], configurable: true }); fi.dispatchEvent(new w.Event('change'));
ok('file upload appears in the Files list', !!(await wait(() => $('#fileList').textContent.includes('notes.txt'))));
click($('[data-fdl]')); ok('file download works', !!(await wait(() => w.__dl === 'notes.txt')));
click($('[data-fdel]')); ok('file delete works', !!(await wait(() => $('#fileList').textContent.includes('No files yet'))));
click($('#nav [data-view=android]')); $('#nodeName').value = 'My Redmi'; click($('#nodeAdd'));
ok('phone registered: token shown once, listed offline until the companion connects', !!(await wait(() => !$('#nodeToken').hidden && /[A-Za-z0-9]{40}/.test($('#nodeToken').textContent) && $('#nodeList').textContent.includes('offline'))));
click($('#nodeTest')); ok('phone action appears for approval with its exact request', !!(await wait(() => $('#androidTasks').textContent.includes('PHONE speak'))));
click($('#nav [data-view=ask]')); $('#trIn').value = 'Good morning'; click($('#trGo'));
ok('translate panel works; 24 reply languages + auto', !!(await wait(() => $('#trOut').textContent.includes('Good morning'))) && $$('#replyLang option').length === 25 && $$('#sttLang option').length === 24);
click($('#nav [data-view=settings]'));
ok('permission levels 1/2/3 shown in Settings', !!(await wait(() => $$('#permBox .card').length === 3 && $('#permBox').textContent.includes('Restricted'))));
$('#aiProv').value = 'gemini'; $('#aiProv').dispatchEvent(new w.Event('change'));
ok('choosing Gemini asks the privacy question, then saves the provider', !!(await wait(async () => (await (await w.fetch('/api/security')).json()).provider === 'gemini')));
$('#aiProv').value = 'workersai'; $('#aiProv').dispatchEvent(new w.Event('change'));
click($('#nav [data-view=settings]'));
click($('#tfaSetup')); ok('2-step setup shows the setup key', !!(await wait(() => !$('#tfaBox').hidden && /[A-Z2-7]{32}/.test($('#tfaBox').textContent))));
ok('security log visible', !!(await wait(() => $('#audit').textContent.includes('vault_set:github'))));
click($('#nav [data-view=settings]'));
ok('usage monitor shown', !!(await wait(() => $('#usage').textContent.includes('AI calls today'))));
$('#sTheme').value = 'violet'; $('#sTheme').dispatchEvent(new w.Event('change')); ok('theme switch', d.body.dataset.theme === 'violet');
$('#sLang').value = 'en'; $('#sLang').dispatchEvent(new w.Event('change')); ok('language switch to English', $('#nav [data-view=ask]').textContent === 'Ask JARVIS');
click($('#clearChat')); ok('clear conversation', !!(await wait(() => $$('#v-ask .msg').length === 0)));
click($('#logout')); ok('logout shows sign-in', !!(await wait(() => $('#auth').classList.contains('on'))));
const r = await fetch(BASE + '/api/me', { headers: { cookie: 'jv=' + (jar.jv || '') } }); ok('server rejects cookie after logout', r.status === 401);
console.log(`\n${pass} passed, ${fail} failed; runtime errors: ${errors.length}`); errors.slice(0, 8).forEach(e => console.log(' !', e));
stop(); process.exit(fail ? 1 : 0);
