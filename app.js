/* JARVIS AI frontend. Talks only to /api/* (the Cloudflare Worker). No API keys here. */
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const LS = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));
let S = Object.assign({ lang: 'te', theme: 'arc', rate: 1, voice: '', model: '', speak: true, notif: false, reply: 'auto', stt: 'te' }, LS('jv_s', {}));
let authed = localStorage.getItem('jv_in') === '1'; // real session is an HttpOnly cookie; JS never sees it
const LM = { te: 'te-IN', en: 'en-IN', hi: 'hi-IN', ta: 'ta-IN', kn: 'kn-IN', ml: 'ml-IN', bn: 'bn-IN', mr: 'mr-IN', gu: 'gu-IN', pa: 'pa-IN', ur: 'ur-PK', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', it: 'it-IT', pt: 'pt-BR', ru: 'ru-RU', ar: 'ar-SA', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', id: 'id-ID', tr: 'tr-TR', vi: 'vi-VN' };
const LNAME = { te: 'తెలుగు', en: 'English', hi: 'हिन्दी', ta: 'தமிழ்', kn: 'ಕನ್ನಡ', ml: 'മലയാളം', bn: 'বাংলা', mr: 'मराठी', gu: 'ગુજરાતી', pa: 'ਪੰਜਾਬੀ', ur: 'اردو', es: 'Español', fr: 'Français', de: 'Deutsch', it: 'Italiano', pt: 'Português', ru: 'Русский', ar: 'العربية', zh: '中文', ja: '日本語', ko: '한국어', id: 'Indonesia', tr: 'Türkçe', vi: 'Tiếng Việt' };
const SCRIPTS = [[/[\u0C00-\u0C7F]/, 'te'], [/[\u0B80-\u0BFF]/, 'ta'], [/[\u0C80-\u0CFF]/, 'kn'], [/[\u0D00-\u0D7F]/, 'ml'], [/[\u0980-\u09FF]/, 'bn'], [/[\u0A80-\u0AFF]/, 'gu'], [/[\u0A00-\u0A7F]/, 'pa'], [/[\u0900-\u097F]/, 'hi'], [/[\u3040-\u30FF]/, 'ja'], [/[\uAC00-\uD7AF]/, 'ko'], [/[\u4E00-\u9FFF]/, 'zh'], [/[\u0400-\u04FF]/, 'ru'], [/[\u0600-\u06FF]/, 'ar']];
const detectLang = t => (SCRIPTS.find(([re]) => re.test(t)) || [])[1] || null; // picks the voice from the script of the reply
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const md = t => esc(t).replace(/```(\w*)\n?([\s\S]*?)```/g, (_, l, c) => `<pre><code>${c}</code></pre>`).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>');

const I18N = {
  en: { ask: 'Ask JARVIS', voice: 'Voice Assistant', agents: 'AI Agents', projects: 'My Projects', study: 'Study Center', coding: 'Coding Center', recovery: 'Device Recovery', activity: 'Agent Activity', files: 'Files', android: 'Android', connect: 'Connections', memory: 'Memory', history: 'Task History', plugins: 'Plugin Store', settings: 'Settings', tagline: 'Your personal intelligence system' },
  te: { ask: 'జార్విస్‌ని అడగండి', voice: 'వాయిస్ అసిస్టెంట్', agents: 'AI ఏజెంట్లు', projects: 'నా ప్రాజెక్టులు', study: 'స్టడీ సెంటర్', coding: 'కోడింగ్ సెంటర్', recovery: 'డివైస్ రికవరీ', activity: 'ఏజెంట్ యాక్టివిటీ', files: 'ఫైళ్లు', android: 'ఆండ్రాయిడ్', connect: 'కనెక్షన్లు', memory: 'మెమరీ', history: 'టాస్క్ చరిత్ర', plugins: 'ప్లగిన్ స్టోర్', settings: 'సెట్టింగ్స్', tagline: 'మీ వ్యక్తిగత ఇంటెలిజెన్స్ సిస్టమ్' },
  hi: { ask: 'जार्विस से पूछें', voice: 'वॉइस असिस्टेंट', agents: 'AI एजेंट', projects: 'मेरे प्रोजेक्ट', study: 'स्टडी सेंटर', coding: 'कोडिंग सेंटर', recovery: 'डिवाइस रिकवरी', activity: 'एजेंट गतिविधि', files: 'फ़ाइलें', android: 'एंड्रॉइड', connect: 'कनेक्शन', memory: 'मेमोरी', history: 'टास्क इतिहास', plugins: 'प्लगिन स्टोर', settings: 'सेटिंग्स', tagline: 'आपका निजी इंटेलिजेंस सिस्टम' }
};
const AGENTS = [['assistant', 'Personal Assistant', 'Planning, reminders, productivity'], ['study', 'Study Agent', 'BPT, NEET, EAPCET, MCQs, notes'], ['coding', 'Coding & Debugging', 'Write, explain and debug code'], ['website', 'Website Builder', 'Complete responsive sites'], ['github', 'GitHub Agent', 'Repos, files, branches, PRs, Actions'], ['bolt', 'Bolt Agent', 'Bolt.new prompts, architecture, GitHub hand-off'], ['browser', 'Browser Agent', 'Read websites (read-only first)'], ['android', 'Android Agent', 'Speak, notify, open apps on your phone'], ['files', 'File Manager', 'Your JARVIS files'], ['research', 'Research Agent', 'Summaries and comparisons'], ['writing', 'Writing Agent', 'Emails, reports, documents'], ['translate', 'Translation Agent', '24 languages'], ['automation', 'DevOps / Automation', 'Cloudflare, Render, deploy hooks'], ['recovery', 'Device Recovery Guide', 'Official lost-phone steps']];
let plugins = [];

function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 3500); }
async function api(path, o = {}) {
  const r = await fetch('/api' + path, { method: o.method || 'GET', headers: { 'content-type': 'application/json' }, body: o.body ? JSON.stringify(o.body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (r.status === 401 && authed) { logout(true); }
  if (!r.ok) throw new Error(d.error || 'Request failed (' + r.status + ')');
  return d;
}
function applySettings() {
  document.body.dataset.theme = S.theme; document.documentElement.lang = S.lang;
  $$('[data-i]').forEach(e => e.textContent = (I18N[S.lang] || I18N.en)[e.dataset.i] || e.textContent);
  $('#msg').placeholder = { en: 'Ask JARVIS…', te: 'తెలుగులో లేదా English లో అడగండి…', hi: 'हिन्दी या English में पूछें…' }[S.lang];
  save('jv_s', S);
}

/* ---------- auth ---------- */
function showAuth(on) { $('#auth').classList.toggle('on', on); }
async function doAuth(kind) {
  try {
    const d = await api('/auth/' + kind, { method: 'POST', body: { email: $('#email').value, password: $('#pass').value, code: $('#code').value || undefined } });
    if (d.need_2fa) { $('#code').hidden = false; $('#code').focus(); return toast('Enter the 6-digit code from your authenticator app'); }
    $('#code').value = ''; authed = true; localStorage.setItem('jv_in', '1'); showAuth(false); boot(); }
  catch (e) { toast(e.message); }
}
$('#authForm').onsubmit = e => { e.preventDefault(); doAuth('login'); };
$('#regBtn').onclick = () => doAuth('register');
function logout(silent) { if (authed && !silent) api('/auth/logout', { method: 'POST' }).catch(() => { }); authed = false; localStorage.removeItem('jv_in'); showAuth(true); }
$('#logout').onclick = () => logout();

/* ---------- nav ---------- */
function go(v) {
  $$('.view').forEach(x => x.classList.toggle('on', x.id === 'v-' + v));
  $$('#nav button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
  ({ agents: () => { loadTasks(); loadPlaybooks(); }, activity: loadActivity, files: loadFiles, android: loadAndroid, history: loadHistory, memory: loadMemory, plugins: loadPlugins, recovery: loadDevices, projects: renderProjects, coding: renderCoding, study: renderPerf, settings: () => { loadSettings(); loadSecurity(); loadAI(); }, connect: loadConnect }[v] || (() => { }))();
}
$$('#nav button').forEach(b => b.onclick = () => go(b.dataset.view));

/* ---------- chat ---------- */
function addMsg(role, text) {
  $$('.log').forEach(l => { const d = document.createElement('div'); d.className = 'msg ' + role; d.innerHTML = md(text); l.appendChild(d); l.scrollTop = l.scrollHeight; });
}
function setOrb(s) { $('#orb').className = 'orb ' + s; $('#orbState').textContent = { listening: 'Listening…', thinking: 'Thinking…', speaking: 'Speaking…', '': 'Ready' }[s]; }
async function ask(text, voice) {
  text = text.trim(); if (!text) return;
  addMsg('user', text); setOrb('thinking');
  try {
    const { reply, agent } = await api('/chat', { method: 'POST', body: { message: text, agent: $('#agent').value, reply_lang: S.reply, model: S.model } });
    addMsg('ai', (agent && $('#agent').value === 'auto' ? '▸ ' + (AGENTS.find(a => a[0] === agent)?.[1] || agent) + '\n' : '') + reply);
    if (S.speak && (voice || listening)) speak(reply); else setOrb(listening ? 'listening' : '');
  } catch (e) { addMsg('ai', '⚠ ' + e.message); setOrb(listening ? 'listening' : ''); }
}
$('#sendBtn').onclick = () => { const v = $('#msg').value; $('#msg').value = ''; ask(v); };
$('#msg').onkeydown = e => { if (e.key === 'Enter') $('#sendBtn').click(); };
$('#clearChat').onclick = async () => { await api('/messages', { method: 'DELETE' }); $$('.log').forEach(l => l.innerHTML = ''); toast('Conversation history cleared'); };
function fillAgentSelects() {
  const opts = '<option value="auto">🧭 Auto (detect intent)</option>' + AGENTS.map(a => `<option value="${a[0]}">${a[1]}</option>`).join('') + plugins.filter(p => p.enabled).map(p => `<option value="plugin:${p.id}">★ ${esc(p.name)}</option>`).join('');
  ['#agent', '#taskAgent'].forEach(s => { const cur = $(s).value; $(s).innerHTML = opts; $(s).value = cur || 'auto'; });
  $('#agentCards').innerHTML = AGENTS.map(a => `<div class="card"><h4>${a[1]}</h4><p class="muted">${a[2]}</p><button class="ghost" data-pick="${a[0]}">Chat with it</button></div>`).join('');
}
document.addEventListener('click', e => { const p = e.target.dataset.pick; if (p) { $('#agent').value = p; go('ask'); $('#msg').focus(); } });

/* ---------- voice ---------- */
let rec, listening = false, actx, raf, stream;
function voices() { return speechSynthesis.getVoices(); }
function speak(t) {
  if (!('speechSynthesis' in window)) return setOrb('');
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(t.replace(/```[\s\S]*?```/g, ' code block. ').replace(/[*#`_]/g, ''));
  const sl = detectLang(t) || (S.reply !== 'auto' ? S.reply : 'en'); // speak in the language the reply is written in
  u.lang = LM[sl] || 'en-IN'; u.rate = S.rate;
  const v = (sl === S.lang && voices().find(v => v.name === S.voice)) || voices().find(v => v.lang.toLowerCase().startsWith(sl));
  if (v) u.voice = v; else if (sl !== 'en') toast('No ' + (LNAME[sl] || sl) + ' voice on this device. Install one in Android Settings → Text-to-speech.');
  u.onstart = () => setOrb('speaking'); u.onend = u.onerror = () => setOrb(listening ? 'listening' : '');
  speechSynthesis.speak(u);
}
const stopSpeak = () => { speechSynthesis.cancel(); setOrb(listening ? 'listening' : ''); };
$('#stopSpeak').onclick = $('#stopSpeak2').onclick = stopSpeak;
async function startWave() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    actx = new AudioContext(); const an = actx.createAnalyser(); an.fftSize = 128; actx.createMediaStreamSource(stream).connect(an);
    const cv = $('#wave'), c = cv.getContext('2d'), buf = new Uint8Array(an.frequencyBinCount);
    const css = getComputedStyle(document.body).getPropertyValue('--a');
    (function draw() { an.getByteFrequencyData(buf); c.clearRect(0, 0, cv.width, cv.height); const w = cv.width / buf.length; buf.forEach((v, i) => { const h = v / 255 * cv.height; c.fillStyle = css; c.fillRect(i * w, (cv.height - h) / 2, w - 2, Math.max(2, h)); }); raf = requestAnimationFrame(draw); })();
  } catch { /* waveform is optional */ }
}
function stopWave() { cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()); actx?.close(); }
function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return toast('Speech recognition is not supported in this browser. Use Chrome, or type instead.');
  rec = new SR(); rec.lang = LM[S.stt] || 'en-IN'; rec.continuous = true; rec.interimResults = false;
  rec.onresult = e => {
    const t = e.results[e.results.length - 1][0].transcript.trim(); speechSynthesis.cancel(); // voice interruption
    if ($('#wake').checked) { const m = t.match(/^(hey |hi |ok )?(jarvis|జార్విస్|जार्विस)[,\s]*(.*)$/i); if (!m) return; if (!m[3]) return speak({ te: 'చెప్పండి', hi: 'जी बोलिए', en: 'Yes?' }[S.lang]); ask(m[3], true); } else ask(t, true);
  };
  rec.onend = () => { if (listening) try { rec.start(); } catch { } };
  rec.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { listening = false; syncVoiceBtn(); toast('Microphone permission denied. Allow it in the browser site settings.'); } };
  listening = true; rec.start(); startWave(); setOrb('listening'); syncVoiceBtn();
}
function stopVoice() { listening = false; rec?.stop(); stopWave(); setOrb(''); syncVoiceBtn(); }
function syncVoiceBtn() { $('#voiceToggle').textContent = listening ? 'Stop listening' : 'Start listening'; }
$('#voiceToggle').onclick = () => listening ? stopVoice() : startVoice();
$('#micBtn').onclick = () => { go('voice'); if (!listening) startVoice(); };
$('#speakOn').onchange = e => { S.speak = e.target.checked; save('jv_s', S); };

/* ---------- tasks ---------- */
let pollT;
const STATE = { planning: 'Planning', running: 'Running', awaiting_approval: 'Waiting for approval', done: 'Completed', failed: 'Failed', cancelled: 'Cancelled' };
const ICON = { done: '✔', running: '⏳', waiting: '✋', waiting_device: '📱', sleeping: '💤', blocked: '⛔', failed: '✖', pending: '○' };
const taskHTML = t => `<div class="card"><b>${esc(t.instruction.slice(0, 120))}</b> <span class="pill ${t.status}">${STATE[t.status] || t.status}</span>
 ${t.plan.map((s, i) => `<div class="step ${s.status}">${ICON[s.status] || '○'} ${i + 1}. ${esc(s.title)} <span class="pill lv${s.level || 1}">L${s.level || 1}</span> <span class="pill">${esc((AGENTS.find(a => a[0] === s.agent) || [0, s.agent || 'agent'])[1])}</span>${s.needs_approval && s.status !== 'done' ? ' <span class="pill">needs approval</span>' : ''}${s.verified === true ? ' <span class="pill done">verified</span>' : ''}${s.status === 'waiting_device' ? ' <span class="pill">waiting for your phone</span>' : ''}${s.restricted ? ' <span class="pill failed">Level 3: you must do this yourself</span>' : ''}${s.preview ? `<div class="muted">▶ ${esc(s.preview)}</div>` : ''}</div>`).join('') || '<div class="muted">Planning the steps…</div>'}
 <div class="row small">${t.status === 'awaiting_approval' ? `<button data-t="${t.id}" data-a="approve">Approve &amp; run</button>` : ''}${['running', 'planning', 'awaiting_approval'].includes(t.status) ? `<button class="ghost" data-t="${t.id}" data-a="cancel">Cancel</button>` : ''}${['failed', 'cancelled'].includes(t.status) ? `<button data-t="${t.id}" data-a="retry">Retry</button>` : ''}</div>
 ${t.result ? `<details open><summary>Final report</summary><div class="out">${md(t.result)}</div></details>` : ''}
 <details><summary>Step outputs & log</summary>${t.plan.filter(s => s.output).map(s => `<div class="out"><b>${esc(s.title)}</b>
${md(s.output)}</div>`).join('')}<div class="muted">${t.log.map(esc).join('<br>')}</div></details></div>`;
let lastStatus = {};
async function loadTasks() {
  clearTimeout(pollT);
  try {
    const { tasks } = await api('/tasks');
    $('#tasks').innerHTML = tasks.map(taskHTML).join('') || '<p class="muted">No tasks yet. Describe one above.</p>';
    const at = $('#androidTasks'); if (at) at.innerHTML = tasks.filter(t => t.plan.some(s => (s.tool || '').startsWith('android.'))).map(taskHTML).join('') || '<p class="muted">No phone actions yet.</p>';
    $('#connTasks').innerHTML = tasks.filter(t => t.plan.some(s => s.tool)).map(taskHTML).join('') || '<p class="muted">No actions on your services yet.</p>';
    tasks.forEach(t => { if (lastStatus[t.id] && lastStatus[t.id] !== t.status && t.status === 'done' && S.notif && Notification.permission === 'granted') new Notification('JARVIS', { body: 'Task finished: ' + t.instruction.slice(0, 60) }); lastStatus[t.id] = t.status; });
    if (tasks.some(t => ['running', 'planning'].includes(t.status)) && ($('#v-agents').classList.contains('on') || $('#v-connect').classList.contains('on') || $('#v-android').classList.contains('on'))) pollT = setTimeout(loadTasks, 2500);
  } catch (e) { toast(e.message); }
}
$('#taskGo').onclick = async () => { const v = $('#taskText').value.trim(); if (!v) return; try { $('#taskGo').disabled = true; await api('/tasks', { method: 'POST', body: { instruction: v, agent: $('#taskAgent').value } }); $('#taskText').value = ''; loadTasks(); } catch (e) { toast(e.message); } $('#taskGo').disabled = false; };
document.addEventListener('click', async e => { const a = e.target.dataset.a; if (!a || !e.target.dataset.t) return; try { await api(`/tasks/${e.target.dataset.t}/${a}`, { method: 'POST' }); loadTasks(); } catch (x) { toast(x.message); } });
async function loadHistory() { const { tasks } = await api('/tasks'); $('#hist').innerHTML = tasks.map(taskHTML).join('') || '<p class="muted">No tasks yet.</p>'; }
$('#clearTasks').onclick = async () => { await api('/tasks', { method: 'DELETE' }); loadHistory(); };

/* ---------- study ---------- */
let studyText = '', pdfText = '';
const LN = { te: 'Telugu (keep medical terms in English)', en: 'English', hi: 'Hindi' };
$('#pdfIn').onchange = async e => {
  const f = e.target.files[0]; if (!f) return; pdfText = '';
  try {
    if (/\.pdf$/i.test(f.name)) {
      if (!window.pdfjsLib) throw new Error('PDF reader failed to load (needs internet).');
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      const pdf = await pdfjsLib.getDocument({ data: await f.arrayBuffer() }).promise;
      for (let i = 1; i <= pdf.numPages && pdfText.length < 6000; i++) pdfText += (await (await pdf.getPage(i)).getTextContent()).items.map(x => x.str).join(' ') + '\n';
    } else pdfText = await f.text();
    pdfText = pdfText.trim().slice(0, 6000);
    $('#pdfInfo').textContent = pdfText ? `Read ${pdfText.length} characters from ${f.name}.` : 'No selectable text found (scanned PDFs need OCR, which is not included).';
  } catch (x) { toast(x.message); }
};
const perf = () => LS('jv_perf', {});
function renderPerf() {
  const p = perf(), k = Object.keys(p); if (!k.length) return;
  $('#perf').innerHTML = k.map(t => { const a = Math.round(p[t].r / p[t].n * 100); return `<div>${esc(t)}: ${p[t].r}/${p[t].n} (${a}%) ${a < 60 ? '<span class="pill failed">weak topic</span>' : ''}</div>`; }).join('');
}
async function study(kind) {
  const topic = $('#topic').value.trim() || $('#subject').value, subj = $('#subject').value, L = LN[$('#studyLang').value];
  const P = {
    explain: `Explain "${topic}" (${subj}) clearly for a BPT/NEET student in ${L}. Include key points, a mnemonic and 3 viva questions.`,
    notes: `Make concise revision notes on "${topic}" (${subj}) in ${L} with headings, bullet points and a quick-recall table.`,
    important: `List 10 important exam questions with short model answers on "${topic}" (${subj}) in ${L}.`,
    timetable: `Create a 7-day study timetable for "${topic}" (${subj}) with daily 2-hour blocks, revision and a mock test on day 7. Language: ${L}.`,
    pdf: `Summarise this document in ${L}, then give key notes and 5 practice questions.\n\n${pdfText}`,
    mcq: `Create 5 MCQs on "${topic}" (${subj}). Return ONLY a JSON array like [{"q":"...","options":["A","B","C","D"],"answer":0,"why":"..."}] where answer is the index of the correct option. Questions in ${L}.`
  };
  if (kind === 'pdf' && !pdfText) return toast('Choose a PDF or text file first.');
  $('#studyOut').textContent = 'Working…';
  try {
    const { text } = await api('/generate', { method: 'POST', body: { prompt: P[kind], agent: 'study', lang: S.lang, model: S.model } });
    if (kind === 'mcq') return renderMCQ(text, topic);
    studyText = text; $('#studyOut').innerHTML = md(text);
  } catch (e) { $('#studyOut').textContent = '⚠ ' + e.message; }
}
function renderMCQ(raw, topic) {
  let qs; try { qs = JSON.parse(raw.match(/\[[\s\S]*\]/)[0]); } catch { $('#studyOut').textContent = 'The model did not return a valid quiz. Try again.'; return; }
  studyText = qs.map((q, i) => `${i + 1}. ${q.q}\n${q.options.map((o, j) => `   ${'ABCD'[j]}) ${o}`).join('\n')}\n   Answer: ${'ABCD'[q.answer]} - ${q.why}`).join('\n\n');
  const box = $('#studyOut'); box.innerHTML = '';
  qs.forEach(q => {
    const d = document.createElement('div'); d.className = 'mcq'; d.innerHTML = `<b>${esc(q.q)}</b>` + q.options.map((o, j) => `<button data-j="${j}">${'ABCD'[j]}. ${esc(o)}</button>`).join('') + '<div class="why muted"></div>';
    d.onclick = e => {
      const j = e.target.dataset.j; if (j === undefined || d.dataset.done) return; d.dataset.done = 1;
      const ok = +j === q.answer; $$('button', d)[q.answer].classList.add('right'); if (!ok) e.target.classList.add('wrong');
      $('.why', d).textContent = (ok ? '✔ Correct. ' : '✘ Incorrect. ') + (q.why || '');
      const p = perf(); p[topic] = p[topic] || { r: 0, n: 0 }; p[topic].n++; if (ok) p[topic].r++; save('jv_perf', p); renderPerf();
    }; box.appendChild(d);
  });
}
$$('[data-study]').forEach(b => b.onclick = () => study(b.dataset.study));
$('#dlNotes').onclick = () => download('jarvis-notes.md', studyText || 'Nothing generated yet.');
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain' })); a.download = name; a.click(); URL.revokeObjectURL(a.href); }

/* ---------- projects & coding ---------- */
let P = LS('jv_proj', { 'My first project': { 'index.html': '<!DOCTYPE html>\n<html>\n<head><meta charset="utf-8"><title>Hello</title></head>\n<body>\n<h1>Hello from JARVIS</h1>\n</body>\n</html>' } });
let curP = Object.keys(P)[0], curF = '';
const saveP = () => save('jv_proj', P);
function renderProjects() {
  $('#projList').innerHTML = Object.keys(P).map(n => `<div class="card"><h4>${esc(n)}</h4><p class="muted">${Object.keys(P[n]).length} file(s)</p><button data-open="${esc(n)}">Open</button> <button class="ghost" data-del="${esc(n)}">Delete</button></div>`).join('');
}
$('#addProj').onclick = () => { const n = $('#newProj').value.trim(); if (!n || P[n]) return toast('Enter a new unique name'); P[n] = { 'index.html': '' }; saveP(); $('#newProj').value = ''; renderProjects(); };
document.addEventListener('click', e => {
  if (e.target.dataset.open) { curP = e.target.dataset.open; curF = ''; go('coding'); }
  if (e.target.dataset.del && confirm('Delete project "' + e.target.dataset.del + '"?')) { delete P[e.target.dataset.del]; if (!Object.keys(P).length) P['My first project'] = { 'index.html': '' }; curP = Object.keys(P)[0]; saveP(); renderProjects(); }
});
function renderCoding() {
  if (!P[curP]) curP = Object.keys(P)[0];
  $('#projSel').innerHTML = Object.keys(P).map(n => `<option ${n === curP ? 'selected' : ''}>${esc(n)}</option>`).join('');
  const files = Object.keys(P[curP]); if (!P[curP][curF]) curF = files[0] ?? '';
  $('#fileSel').innerHTML = files.map(f => `<option ${f === curF ? 'selected' : ''}>${esc(f)}</option>`).join('');
  $('#editor').value = P[curP][curF] ?? ''; syncEd();
}
$('#projSel').onchange = e => { curP = e.target.value; curF = ''; renderCoding(); };
$('#fileSel').onchange = e => { curF = e.target.value; renderCoding(); };
$('#saveFile').onclick = () => { if (!curF) return toast('Create a file first'); P[curP][curF] = $('#editor').value; saveP(); toast('Saved'); };
$('#newFile').onclick = () => { const n = prompt('File name (html, css, js, py, json, md)'); if (!n || !/^[\w.-]+\.(html|css|js|py|json|md)$/i.test(n)) return n && toast('Use a simple name ending in .html .css .js .py .json or .md'); P[curP][n] = ''; curF = n; saveP(); renderCoding(); };
$('#delFile').onclick = () => { if (curF && confirm('Delete ' + curF + '?')) { delete P[curP][curF]; curF = ''; saveP(); renderCoding(); } };
$('#dlFile').onclick = () => curF && download(curF, $('#editor').value);
$('#bkAll').onclick = () => download('jarvis-projects-backup.json', JSON.stringify(P, null, 2));
$('#runPrev').onclick = () => {
  const f = P[curP], html = $('#editor').value; const fr = $('#prev'); fr.style.display = 'block';
  const doc = html + (f['style.css'] ? `<style>${f['style.css']}</style>` : '') + (f['app.js'] ? `<script>${f['app.js'].replace(/<\/script/gi, '<\\/script')}<\/script>` : '');
  fr.addEventListener('load', () => fr.contentWindow.postMessage(doc, '*'), { once: true }); // isolated page, no access to JARVIS
  fr.src = '/preview.html?' + Date.now();
};
$$('[data-code]').forEach(b => b.onclick = async () => {
  const k = b.dataset.code, code = $('#editor').value;
  const pr = { explain: `Explain this ${curF} code step by step:\n\n${code}`, debug: `Find and fix bugs in this ${curF}. Explain each error, then give the full corrected code:\n\n${code}`, improve: `Improve this ${curF} (readability, performance, accessibility). Give the full updated code and list changes:\n\n${code}`, generate: $('#genPrompt').value }[k];
  if (!pr) return toast('Describe what to generate'); $('#codeOut').textContent = 'Working…';
  try { const { text } = await api('/generate', { method: 'POST', body: { prompt: pr.slice(0, 11000), agent: 'coding', lang: S.lang, model: S.model } }); $('#codeOut').innerHTML = md(text) + '<div class="row"><button class="ghost" id="useCode">Put first code block into editor</button></div>'; $('#useCode').onclick = () => { const m = text.match(/```\w*\n([\s\S]*?)```/); if (m) { $('#editor').value = m[1]; syncEd(); toast('Inserted. Press Save to keep it.'); } }; }
  catch (e) { $('#codeOut').textContent = '⚠ ' + e.message; }
});

/* editor syntax highlighting (textarea over a coloured <pre>) */
const KW = /\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|async|await|try|catch|throw|def|elif|None|True|False|in|is|not|and|or|lambda|with|as|pass|break|continue|null|true|false|undefined|this|print|self)\b/;
const STR = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/, NUM = /\b\d+(?:\.\d+)?\b/;
const TOK = {
  js: [['c', /\/\/.*|\/\*[\s\S]*?\*\//], ['s', new RegExp(STR.source + '|`(?:\\\\.|[^`\\\\])*`')], ['n', NUM], ['k', KW]],
  py: [['c', /#.*/], ['s', new RegExp('"""[\\s\\S]*?"""|' + STR.source)], ['n', NUM], ['k', KW]],
  css: [['c', /\/\*[\s\S]*?\*\//], ['s', STR], ['n', /#[0-9a-fA-F]{3,8}\b|\b\d+(?:\.\d+)?(?:px|em|rem|%|vh|vw|s)?\b/], ['k', /[\w-]+(?=\s*:)/]],
  html: [['c', /<!--[\s\S]*?-->/], ['k', /<\/?[\w-]+|\/?>/], ['s', /"[^"]*"|'[^']*'/]],
  json: [['k', /"(?:\\.|[^"\\])*"(?=\s*:)/], ['s', /"(?:\\.|[^"\\])*"/], ['n', /-?\b\d+(?:\.\d+)?\b/], ['k', /\b(?:true|false|null)\b/]],
  md: [['k', /^#{1,6} .*$/], ['s', /`[^`\n]*`/], ['c', /^\s*[-*] /]]
};
function hl(code, f) {
  const t = TOK[(f.split('.').pop() || '').toLowerCase()]; if (!t) return esc(code) + '\n';
  const rx = new RegExp(t.map(x => '(' + x[1].source + ')').join('|'), 'gm'); let out = '', last = 0, m;
  while ((m = rx.exec(code))) {
    if (!m[0]) { rx.lastIndex++; continue; }
    out += esc(code.slice(last, m.index)) + `<span class="t${t[m.slice(1).findIndex(x => x !== undefined)][0]}">${esc(m[0])}</span>`; last = m.index + m[0].length;
  }
  return out + esc(code.slice(last)) + '\n';
}
function syncEd() { const ed = $('#editor'); $('#hl code').innerHTML = hl(ed.value, curF || 'x.txt'); $('#hl').scrollTop = ed.scrollTop; $('#hl').scrollLeft = ed.scrollLeft; }
$('#editor').addEventListener('input', syncEd);
$('#editor').addEventListener('scroll', () => { $('#hl').scrollTop = $('#editor').scrollTop; $('#hl').scrollLeft = $('#editor').scrollLeft; });
$('#editor').addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); const t = e.target, s = t.selectionStart; t.value = t.value.slice(0, s) + '  ' + t.value.slice(t.selectionEnd); t.selectionStart = t.selectionEnd = s + 2; syncEd(); } });

/* ---------- device recovery ---------- */
async function loadDevices() {
  try {
    const { devices } = await api('/devices');
    $('#devices').innerHTML = devices.map(d => `<div class="card"><b>${esc(d.name)}</b> <span class="muted">${esc(d.model || '')}</span><br>
     ${d.lat != null ? `Last shared location: <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lng}#map=17/${d.lat}/${d.lng}">${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}</a> · ${new Date(d.updated).toLocaleString()}${d.battery != null ? ' · battery ' + Math.round(d.battery * 100) + '%' : ''}` : '<span class="muted">No location shared yet.</span>'}
     <div class="row small"><button data-share="${d.id}">Share this phone's location now</button><button class="ghost" data-dh="${d.id}">History</button><button class="ghost" data-dd="${d.id}">Remove</button></div><div class="row small"><button class="ghost" data-follow="${d.id}">Follow live (this phone, page open)</button><button class="ghost" data-bc="${d.id}">${d.beacon ? 'New background-tracking link' : 'Set up background tracking'}</button>${d.beacon ? `<button class="ghost" data-bx="${d.id}">Revoke link</button>` : ''}</div><div id="bc${d.id}"></div><div id="dh${d.id}" class="muted"></div></div>`).join('') || '<p class="muted">No devices registered.</p>';
  } catch (e) { toast(e.message); }
}
$('#dAdd').onclick = async () => { try { await api('/devices', { method: 'POST', body: { name: $('#dName').value, model: $('#dModel').value, phone: $('#dPhone').value.replace(/[^\d+]/g, ''), imei: $('#dImei').value, history_consent: $('#dHist').checked } }); ['#dName', '#dModel', '#dPhone', '#dImei'].forEach(s => $(s).value = ''); loadDevices(); } catch (e) { toast(e.message); } };
document.addEventListener('click', async e => {
  const d = e.target.dataset;
  try {
    if (d.share) {
      if (!confirm('Share THIS phone’s current GPS location with your JARVIS account?')) return;
      const pos = await new Promise((ok, no) => navigator.geolocation.getCurrentPosition(ok, no, { enableHighAccuracy: true, timeout: 15000 }));
      let battery = null; try { battery = (await navigator.getBattery()).level; } catch { }
      await api(`/devices/${d.share}/location`, { method: 'POST', body: { lat: pos.coords.latitude, lng: pos.coords.longitude, battery } }); toast('Location shared'); loadDevices();
    }
    if (d.dd && confirm('Remove this device and its history?')) { await api('/devices/' + d.dd, { method: 'DELETE' }); loadDevices(); }
    if (d.dh) { const { history } = await api(`/devices/${d.dh}/history`); $('#dh' + d.dh).innerHTML = history.length ? history.map(h => `${new Date(h.ts).toLocaleString()}: ${h.lat.toFixed(4)}, ${h.lng.toFixed(4)}`).join('<br>') : 'No history (history consent is off or nothing shared).'; }
  } catch (x) { toast(x.code === 1 ? 'Location permission denied' : x.message); }
});
$('#lkGo').onclick = async () => { try { const r = await api(`/devices/lookup?by=${$('#lkBy').value}&value=${encodeURIComponent($('#lkVal').value)}`); const d = r.device; $('#lkOut').innerHTML = (d ? `<b>${esc(d.name)}</b> ${esc(d.model || '')}<br>${d.lat != null ? `Last shared location: <a target="_blank" rel="noopener" href="https://www.openstreetmap.org/?mlat=${d.lat}&mlon=${d.lng}#map=17/${d.lat}/${d.lng}">${d.lat.toFixed(5)}, ${d.lng.toFixed(5)}</a> (${new Date(d.updated).toLocaleString()})` : 'Registered, but it has never shared a location.'}` : 'No device in your account matches.') + `<p class="muted">${esc(r.note)}</p>`; } catch (e) { toast(e.message); } };

/* ---------- connections (GitHub / Cloudflare / Render) ---------- */
const CONNS = [['github', 'GitHub token', 'Fine-grained personal access token: Contents + Issues + Pull requests + Actions (write), Metadata (read)'], ['cloudflare', 'Cloudflare API token', 'Least-privilege token, e.g. read access to Pages and Workers'], ['cloudflare_account', 'Cloudflare Account ID', 'Cloudflare dashboard → account home'], ['render', 'Render API key', 'Render → Account Settings → API Keys'], ['gemini', 'Gemini API key (optional)', 'Free key from Google AI Studio. Free tier: Google may use prompts to improve its products, so keep private data off it'], ['browser_url', 'Browser runtime URL', 'https://… of your Playwright runtime (see docs/BROWSER-RUNTIME.md)'], ['browser_secret', 'Browser runtime secret', 'The RUNTIME_SECRET you set on the runtime']];
let TOOLS = [];
async function loadConnect() {
  try {
    const v = await api('/vault'); const have = new Set(v.items.map(i => i.name));
    if (!v.ready) toast('Server needs the VAULT_KEY secret first (see README).');
    $('#vaultList').innerHTML = CONNS.map(c => `<div class="card"><b>${c[1]}</b> ${have.has(c[0]) ? '<span class="pill done">connected</span>' : '<span class="pill">not set</span>'}<div class="muted">${c[2]}</div><div class="row"><input type="password" autocomplete="off" data-vin="${c[0]}" placeholder="Paste to ${have.has(c[0]) ? 'replace' : 'save'} (write-only)"><button data-vs="${c[0]}">Save</button>${have.has(c[0]) ? `<button class="ghost" data-vd="${c[0]}">Remove</button>` : ''}</div></div>`).join('')
      + [...have].filter(n => n.startsWith('hook:')).map(n => `<div class="card row"><div style="flex:1">🔗 Deploy hook <b>${esc(n.slice(5))}</b> <span class="pill done">saved</span></div><button class="ghost" data-vd="${esc(n)}">Remove</button></div>`).join('');
    if (!TOOLS.length) { TOOLS = (await api('/tools')).tools; $('#toolSel').innerHTML = TOOLS.map(t => `<option value="${t.name}">${t.risk === 'read' ? '👁' : '✏️'} ${t.name}</option>`).join(''); }
    renderToolArgs(); loadTasks();
  } catch (e) { toast(e.message); }
}
function renderToolArgs() {
  const t = TOOLS.find(x => x.name === $('#toolSel').value); if (!t) return;
  $('#toolDoc').textContent = t.doc + (t.risk === 'read' ? ' (read-only)' : ' (changes something, needs your approval)');
  $('#toolArgs').innerHTML = Object.entries(t.args).map(([k, ty]) => ty.startsWith('text') ? `<textarea data-targ="${k}" data-ty="${ty}" rows="4" placeholder="${k}"></textarea>` : `<input data-targ="${k}" data-ty="${ty}" placeholder="${k} (${ty})">`).join('');
}
$('#toolSel').onchange = renderToolArgs;
$('#toolRun').onclick = async () => {
  const args = {}; $$('[data-targ]').forEach(el => { let v = el.value.trim(); if (v === '') return; if (el.dataset.ty.startsWith('boolean')) v = v === 'true'; args[el.dataset.targ] = v; });
  try { await api('/tasks/tool', { method: 'POST', body: { tool: $('#toolSel').value, args } }); loadTasks(); } catch (e) { toast(e.message); }
};
$('#hAdd').onclick = async () => { try { await api('/vault', { method: 'PUT', body: { name: 'hook:' + $('#hName').value.trim().toLowerCase(), value: $('#hUrl').value.trim() } }); $('#hName').value = $('#hUrl').value = ''; toast('Hook saved (encrypted)'); loadConnect(); } catch (e) { toast(e.message); } };
document.addEventListener('click', async e => {
  const d = e.target.dataset;
  try {
    if (d.vs) { const inp = $(`[data-vin="${d.vs}"]`); await api('/vault', { method: 'PUT', body: { name: d.vs, value: inp.value.trim() } }); inp.value = ''; toast('Saved (encrypted)'); loadConnect(); }
    if (d.vd && confirm('Remove this connection?')) { await api('/vault/' + encodeURIComponent(d.vd), { method: 'DELETE' }); loadConnect(); }
    if (d.bc) {
      if (!confirm('Create a private tracking link for this device? Anyone holding the link can update this device’s location, so keep it secret. Use it only on a phone you own.')) return;
      const { token } = await api(`/devices/${d.bc}/beacon`, { method: 'POST' }); const u = location.origin + '/api/beacon/' + token;
      $('#bc' + d.bc).innerHTML = `<div class="out">On THIS phone install <b>Traccar Client</b> or <b>OwnTracks</b> (HTTP mode), set the server URL to:\n${esc(u)}\n\nTurn the service on. It then reports GPS in the background even when JARVIS is closed. The link is shown only now; creating a new one revokes the old one.</div>`;
    }
    if (d.bx && confirm('Revoke the tracking link?')) { await api(`/devices/${d.bx}/beacon`, { method: 'DELETE' }); loadDevices(); }
    if (d.follow) toggleFollow(+d.follow);
  } catch (x) { toast(x.message); }
});
let watchId = null, lastSent = 0;
function toggleFollow(id) {
  if (watchId !== null) { navigator.geolocation.clearWatch(watchId); watchId = null; $('#followBar').hidden = true; return toast('Live sharing stopped'); }
  if (!confirm('Share this phone’s GPS with your JARVIS about once a minute while this page stays open?')) return;
  $('#followBar').hidden = false;
  watchId = navigator.geolocation.watchPosition(async p => {
    if (Date.now() - lastSent < 60000) return; lastSent = Date.now(); let battery = null; try { battery = (await navigator.getBattery()).level; } catch { }
    api(`/devices/${id}/location`, { method: 'POST', body: { lat: p.coords.latitude, lng: p.coords.longitude, battery } }).then(loadDevices).catch(() => { });
  }, () => { toast('Location permission denied'); toggleFollow(0); }, { enableHighAccuracy: true, maximumAge: 30000 });
}
$('#followStop').onclick = () => toggleFollow(0);

/* ---------- security settings ---------- */
async function loadSecurity() {
  try {
    const s = await api('/security'); $('#askReads').checked = s.ask_reads;
    $('#tfaState').textContent = s.two_factor ? '2-step verification is ON.' : '2-step verification is OFF. Turn it on: it is the single best protection for your account.';
    $('#tfaSetup').hidden = s.two_factor; if (s.two_factor) { $('#tfaRow').hidden = true; $('#tfaBox').hidden = true; } // never hide a setup key that is being shown
    $('#audit').innerHTML = (await api('/audit')).items.map(a => `${new Date(a.ts).toLocaleString()} · ${esc(a.action)}`).join('<br>') || 'Nothing yet.';
  } catch { }
}
$('#askReads').onchange = e => api('/security', { method: 'PUT', body: { ask_reads: e.target.checked } }).catch(x => toast(x.message));
$('#tfaSetup').onclick = async () => { try { const r = await api('/2fa/setup', { method: 'POST' }); $('#tfaBox').hidden = $('#tfaRow').hidden = false; $('#tfaBox').textContent = `In Google Authenticator / Aegis / Authy choose “Enter a setup key” and type:\n\n${r.secret}\n\n(account: JARVIS, type: time-based). Then enter the 6-digit code below. Save this key somewhere safe: it is your recovery.`; } catch (e) { toast(e.message); } };
$('#tfaEnable').onclick = async () => { try { await api('/2fa/enable', { method: 'POST', body: { code: $('#tfaCode').value } }); toast('2-step verification is ON'); loadSecurity(); } catch (e) { toast(e.message); } };
$('#tfaOff').onclick = async () => { try { await api('/2fa/disable', { method: 'POST', body: { password: $('#offPw').value, code: $('#offCode').value } }); toast('2-step verification turned off'); loadSecurity(); } catch (e) { toast(e.message); } };
$('#pwGo').onclick = async () => { try { await api('/auth/password', { method: 'POST', body: { old: $('#pwOld').value, next: $('#pwNew').value } }); $('#pwOld').value = $('#pwNew').value = ''; toast('Password changed; other devices signed out'); } catch (e) { toast(e.message); } };
$('#logoutAll').onclick = async () => { try { await api('/auth/logout-all', { method: 'POST' }); } catch { } logout(true); };

/* ---------- v5: languages, playbooks, Bolt studio, activity, files, Android, translate, AI provider, permissions ---------- */
function fillLangSelects() {
  const opts = Object.entries(LNAME).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
  $('#replyLang').innerHTML = '<option value="auto">🌐 Auto-detect</option>' + opts; $('#replyLang').value = S.reply;
  $('#sttLang').innerHTML = opts; $('#sttLang').value = S.stt; $('#trTo').innerHTML = opts; $('#trTo').value = 'te';
}
$('#replyLang').onchange = e => { S.reply = e.target.value; save('jv_s', S); };
$('#sttLang').onchange = e => { S.stt = e.target.value; save('jv_s', S); if (listening) { stopVoice(); startVoice(); } };
$('#trGo').onclick = async () => { try { $('#trOut').textContent = 'Translating…'; const r = await api('/translate', { method: 'POST', body: { text: $('#trIn').value, to: $('#trTo').value, model: S.model } }); $('#trOut').textContent = r.text; } catch (e) { $('#trOut').textContent = '⚠ ' + e.message; } };
$('#trSpeak').onclick = () => speak($('#trOut').textContent);

let PBS = [];
async function loadPlaybooks() {
  try { if (!PBS.length) PBS = (await api('/playbooks')).playbooks; } catch { return; }
  $('#playbooks').innerHTML = PBS.map(p => `<div class="card"><h4>${esc(p.title)}</h4>${Object.entries(p.inputs).map(([k, ty]) => ty.startsWith('text') ? `<textarea rows="2" data-pb="${p.id}" data-k="${k}" placeholder="${esc(k)}"></textarea>` : `<input data-pb="${p.id}" data-k="${k}" data-ty="${esc(ty)}" placeholder="${esc(k)} · ${esc(ty)}">`).join('')}<button data-pbrun="${p.id}">Start playbook</button></div>`).join('');
}
document.addEventListener('click', async e => {
  const id = e.target.dataset.pbrun; if (!id) return;
  const inputs = {}; $$(`[data-pb="${id}"]`).forEach(el => { let v = el.value.trim(); if (!v) return; if ((el.dataset.ty || '').startsWith('number')) v = Number(v); inputs[el.dataset.k] = v; });
  try { await api('/playbooks/' + id, { method: 'POST', body: { inputs } }); toast('Playbook started: approve each step below'); loadTasks(); } catch (x) { toast(x.message); }
});
$('#boltGo').onclick = async () => { try { const inputs = { idea: $('#boltIdea').value.trim() }; if ($('#boltRepo').value.trim()) inputs.repo = $('#boltRepo').value.trim(); await api('/playbooks/bolt_prepare', { method: 'POST', body: { inputs } }); toast('Preparing your Bolt prompt…'); loadTasks(); } catch (e) { toast(e.message); } };

const AG_LABEL = { orchestrator: '🧠 Central brain', assistant: 'Personal', github: 'GitHub', bolt: 'Bolt', browser: 'Browser', android: 'Android', website: 'Website', coding: 'Coding', files: 'Files', research: 'Research', translate: 'Translate', automation: 'DevOps', study: 'Study', writing: 'Writing', recovery: 'Recovery' };
let actT;
async function loadActivity() {
  clearTimeout(actT);
  try {
    const a = await api('/activity');
    $('#agentGrid').innerHTML = Object.entries(a.agents).map(([k, v]) => `<div class="ag ${v.state}"><b>${AG_LABEL[k] || k}</b><div class="muted">${v.state === 'busy' ? '● working · task #' + v.task : v.state === 'waiting' ? '✋ waiting for you · task #' + v.task : k === 'android' ? (v.online ? '📱 phone online' : '📱 phone offline') : 'idle'}</div></div>`).join('');
    $('#actList').innerHTML = a.recent.map(r => `<div class="step ${r.status}">#${r.task} · step ${r.step} · <b>${esc(AG_LABEL[r.agent] || r.agent)}</b>${r.tool ? ' · ' + esc(r.tool) : ''} <span class="pill lv${r.level}">L${r.level}</span> <span class="pill ${r.status}">${esc(r.status.replace('_', ' '))}</span> <span class="muted">${esc(r.title)}</span></div>`).join('') || '<p class="muted">No activity yet.</p>';
  } catch { }
  if ($('#v-activity').classList.contains('on')) actT = setTimeout(loadActivity, 3000);
}

async function loadFiles() {
  try { const { files } = await api('/files'); $('#fileList').innerHTML = files.map(f => `<div class="card row"><div style="flex:1">📄 <b>${esc(f.name)}</b> <span class="muted">#${f.id} · ${esc(f.mime)} · ${(f.size / 1024).toFixed(1)} KB</span></div><button class="ghost" data-fdl="${f.id}">Download</button><button class="ghost" data-fdel="${f.id}">Delete</button></div>`).join('') || '<p class="muted">No files yet.</p>'; } catch (e) { toast(e.message); }
}
$('#fileUp').onchange = async e => {
  for (const f of e.target.files) {
    try {
      if (f.size > 1000000) { toast(f.name + ' is over 1 MB'); continue; }
      const b64 = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
      await api('/files', { method: 'POST', body: { name: f.name.replace(/[^\w.\- ]/g, '_').slice(0, 80), mime: f.type || 'application/octet-stream', b64 } });
    } catch (x) { toast(x.message); }
  }
  e.target.value = ''; loadFiles();
};
document.addEventListener('click', async e => {
  const d = e.target.dataset;
  try {
    if (d.fdl) { const f = await api('/files/' + d.fdl); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(f.b64), c => c.charCodeAt(0))], { type: f.mime })); a.download = f.name; a.click(); URL.revokeObjectURL(a.href); }
    if (d.fdel && confirm('Delete this file?')) { await api('/files/' + d.fdel, { method: 'DELETE' }); loadFiles(); }
    if (d.nrm && confirm('Remove this phone?')) { await api('/android/nodes/' + d.nrm, { method: 'DELETE' }); loadAndroid(); }
  } catch (x) { toast(x.message); }
});

async function loadAndroid() {
  try {
    const { nodes } = await api('/android/nodes');
    $('#nodeList').innerHTML = nodes.map(n => `<div class="card row"><div style="flex:1">📱 <b>${esc(n.name)}</b> <span class="pill ${n.online ? 'done' : ''}">${n.online ? 'online' : 'offline'}</span><div class="muted">${n.last_seen ? 'last seen ' + new Date(n.last_seen).toLocaleString() : 'never connected'}</div></div><button class="ghost" data-nrm="${n.id}">Remove</button></div>`).join('') || '<p class="muted">No phone connected yet.</p>';
    loadTasks();
  } catch (e) { toast(e.message); }
}
$('#nodeAdd').onclick = async () => { try { const r = await api('/android/nodes', { method: 'POST', body: { name: $('#nodeName').value.trim() || 'My phone' } }); $('#nodeToken').hidden = false; $('#nodeToken').textContent = `Server address:\n${location.origin}\n\nPhone token (shown ONLY now: copy it):\n${r.token}`; loadAndroid(); } catch (e) { toast(e.message); } };
$('#nodeTest').onclick = async () => { try { await api('/tasks/tool', { method: 'POST', body: { tool: 'android.speak', args: { text: 'Hello, JARVIS is connected to this phone.' } } }); toast('Created: approve it below'); loadTasks(); } catch (e) { toast(e.message); } };

async function loadAI() {
  try {
    const s = await api('/security'); $('#aiProv').value = s.provider; $('#gemModel').value = s.gemini_model; $('#gemMem').checked = s.gemini_memory;
    $('#gemState').textContent = s.has_gemini ? 'Gemini key saved (encrypted).' : 'No Gemini key saved yet: add it in Connections.';
    const p = await api('/permissions');
    $('#permBox').innerHTML = p.levels.map(l => `<div class="card"><b class="lv${l.level}">Level ${l.level} · ${esc(l.name)}</b><p class="muted">${esc(l.desc)}</p><div class="muted">${l.tools.length ? esc(l.tools.join(', ')) : (l.examples || []).map(esc).join(' · ')}</div></div>`).join('') + `<p class="muted">${esc(p.cost_policy)}</p>`;
  } catch { }
}
$('#aiProv').onchange = async e => {
  const v = e.target.value;
  if (v !== 'workersai' && !confirm('Gemini free tier: Google may use your prompts to improve its products, and people may review them. Do NOT use it for private or personal data. JARVIS will not send your saved memory unless you allow it below. Continue?')) { loadAI(); return; }
  try { await api('/security', { method: 'PUT', body: { provider: v } }); toast('AI provider: ' + v); } catch (x) { toast(x.message); loadAI(); }
};
$('#gemModel').onchange = async e => { try { await api('/security', { method: 'PUT', body: { gemini_model: e.target.value.trim() } }); toast('Model saved'); } catch (x) { toast(x.message); } };
$('#gemMem').onchange = async e => {
  if (e.target.checked && !confirm('Send your saved memory and project notes to Gemini with each request? Google may use free-tier prompts to improve its products.')) { e.target.checked = false; return; }
  try { await api('/security', { method: 'PUT', body: { gemini_memory: e.target.checked } }); } catch (x) { toast(x.message); }
};
$('#aiTest').onclick = async () => { try { const r = await api('/ai/test', { method: 'POST' }); toast(r.ok ? `✔ ${r.provider} answered: ${r.text}` : `✖ ${r.provider}: ${r.error}`); } catch (e) { toast(e.message); } };

/* ---------- memory ---------- */
async function loadMemory() {
  const { items } = await api('/memory');
  $('#memList').innerHTML = items.map(m => `<div class="card row"><input value="${esc(m.k)}" data-mk="${m.id}"><input value="${esc(m.v)}" data-mv="${m.id}"><button class="ghost" data-ms="${m.id}">Save</button><button class="ghost" data-md="${m.id}">Delete</button></div>`).join('') || '<p class="muted">Nothing remembered yet.</p>';
}
$('#mAdd').onclick = async () => { try { await api('/memory', { method: 'POST', body: { key: $('#mKey').value, value: $('#mVal').value } }); $('#mKey').value = $('#mVal').value = ''; loadMemory(); } catch (e) { toast(e.message); } };
document.addEventListener('click', async e => {
  const d = e.target.dataset;
  if (d.md) { await api('/memory/' + d.md, { method: 'DELETE' }); loadMemory(); }
  if (d.ms) { await api('/memory/' + d.ms, { method: 'PUT', body: { key: $(`[data-mk="${d.ms}"]`).value, value: $(`[data-mv="${d.ms}"]`).value } }); toast('Updated'); }
});
async function exportAll() { download('jarvis-export.json', JSON.stringify({ server: await api('/export'), projects: P, settings: S }, null, 2)); }
$('#mExport').onclick = $('#exportAll').onclick = () => exportAll().catch(e => toast(e.message));

/* ---------- plugins ---------- */
const CATALOG = [
  { name: 'Anatomy Mnemonics', description: 'Memory tricks for anatomy', prompt: 'For every topic, give a vivid mnemonic, a clinical correlation and a 3-line recap. Explain in the user\'s language, keep Latin terms.' },
  { name: 'Email Polisher', description: 'Makes emails clear and polite', prompt: 'Rewrite the user\'s text as a clear, polite, professional email with a subject line. Offer a shorter version too.' },
  { name: 'Code Reviewer', description: 'Strict but kind code review', prompt: 'Review code for bugs, security issues and readability. Output: Issues (by severity), Fixes, Improved code.' },
  { name: 'Viva Examiner', description: 'Oral exam practice', prompt: 'Act as a viva examiner: ask one question at a time, wait for the answer, then grade it out of 10 with feedback.' }];
async function loadPlugins() {
  const r = await api('/plugins'); plugins = r.plugins; fillAgentSelects();
  $('#catalog').innerHTML = CATALOG.map((c, i) => `<div class="card"><h4>${c.name}</h4><p class="muted">${c.description}</p><button class="ghost" data-inst="${i}">Install</button></div>`).join('');
  $('#plugList').innerHTML = plugins.map(p => `<div class="card row"><div style="flex:1"><b>${esc(p.name)}</b><br><span class="muted">${esc(p.description)}</span></div><label class="check"><input type="checkbox" data-pe="${p.id}" ${p.enabled ? 'checked' : ''}> Enabled</label><button class="ghost" data-pd="${p.id}">Remove</button></div>`).join('') || '<p class="muted">No skills installed.</p>';
}
$('#pAdd').onclick = async () => { try { await api('/plugins', { method: 'POST', body: { name: $('#pName').value, description: $('#pDesc').value, prompt: $('#pPrompt').value } }); ['#pName', '#pDesc', '#pPrompt'].forEach(s => $(s).value = ''); loadPlugins(); } catch (e) { toast(e.message); } };
document.addEventListener('click', async e => {
  const d = e.target.dataset;
  if (d.inst) { await api('/plugins', { method: 'POST', body: CATALOG[d.inst] }); loadPlugins(); toast('Installed. Pick it in the agent list.'); }
  if (d.pd) { await api('/plugins/' + d.pd, { method: 'DELETE' }); loadPlugins(); }
});
document.addEventListener('change', async e => { if (e.target.dataset.pe) { await api('/plugins/' + e.target.dataset.pe, { method: 'PUT', body: { enabled: e.target.checked } }); loadPlugins(); } });

/* ---------- settings ---------- */
async function loadSettings() {
  $('#sLang').value = S.lang; $('#sModel').value = S.model; $('#sRate').value = S.rate; $('#sTheme').value = S.theme; $('#sNotif').checked = S.notif;
  const vs = voices(); $('#sVoice').innerHTML = '<option value="">Auto (by language)</option>' + vs.map(v => `<option value="${esc(v.name)}" ${v.name === S.voice ? 'selected' : ''}>${esc(v.name)} (${v.lang})</option>`).join('');
  try { $('#acct').textContent = 'Signed in as ' + (await api('/me')).email; } catch { }
  try { const u = await api('/usage'); $('#usage').textContent = `Usage: ${u.ai_calls_today} AI calls today · ${u.messages} messages · ${u.tasks} tasks · ${u.memory} memories (limit ${u.limits.ai_per_minute} AI calls/minute)`; } catch { }
}
const bind = (id, key, f = x => x) => $(id).onchange = e => { S[key] = f(e.target.type === 'checkbox' ? e.target.checked : e.target.value); applySettings(); };
bind('#sLang', 'lang'); bind('#sModel', 'model'); bind('#sVoice', 'voice'); bind('#sRate', 'rate', Number); bind('#sTheme', 'theme');
$('#sNotif').onchange = async e => { S.notif = e.target.checked && (await Notification.requestPermission()) === 'granted'; e.target.checked = S.notif; save('jv_s', S); };
$('#delAcct').onclick = async () => { if (confirm('Permanently delete your account and all server data?')) { await api('/account', { method: 'DELETE' }); logout(true); toast('Account deleted'); } };
let deferred; window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; $('#installBtn').hidden = false; });
$('#installBtn').onclick = async () => { deferred?.prompt(); deferred = null; $('#installBtn').hidden = true; };
if ('speechSynthesis' in window) speechSynthesis.onvoiceschanged = () => $('#v-settings').classList.contains('on') && loadSettings();

/* ---------- boot ---------- */
async function boot() {
  applySettings(); fillLangSelects(); fillAgentSelects(); $('#speakOn').checked = S.speak;
  try { plugins = (await api('/plugins')).plugins; fillAgentSelects(); } catch { }
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => { });
applySettings();
if (authed) { showAuth(false); boot(); } else showAuth(true);
