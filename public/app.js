import { Camera, FILTERS } from '/camera.js';
import { setupCalls } from '/call.js';
import { setupGames } from '/games.js';
import { inspect, convert, shrink, MAX_SEC } from '/video.js';
import { STICKERS, stickerImg, makeSticker } from '/stickers.js';
const $ = i => document.getElementById(i), all = s => [...document.querySelectorAll(s)];
const el = (tag, cls, ...kids) => { const e = document.createElement(tag); if (cls) e.className = cls; e.append(...kids.filter(k => k != null && k !== false)); return e; };
const btn = (cls, txt, fn, label) => { const b = el('button', cls, txt); b.type = 'button'; b.onclick = fn; if (label) b.setAttribute('aria-label', label); return b; };
let S = null, tab = 'camera', chat = null, target = null, tt;
const T = $('toast');
function toast(t, tap) { const b = T; b.textContent = t; b.onclick = tap ? () => { b.hidden = true; tap(); } : null; b.hidden = false; ($('sheet').open ? $('sheet') : document.body).append(b); clearTimeout(tt); tt = setTimeout(() => { b.hidden = true; }, 3500); }
const VER = document.querySelector('meta[name=versie]').content;
async function api(name, data = {}, raw) {
  if (name === 'state') data = { v: VER };
  let r; try { if (raw?.size > 1e6) r = await upload(raw); else r = await fetch('/api/' + name, { method: 'POST', headers: { 'content-type': raw ? raw.type : 'application/json' }, body: raw || JSON.stringify(data) }); } catch { throw new Error('Geen verbinding. Probeer het opnieuw.'); }
  const j = await r.json().catch(() => ({ error: 'Er ging iets mis. Probeer het opnieuw.' }));
  if (r.status === 401 && S) { S = null; ws?.close(); location.reload(); }
  if (!r.ok) throw new Error(j.error); return j;
}
const upload = raw => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('POST', '/api/media'); x.setRequestHeader('content-type', raw.type); x.setRequestHeader('x-versie', VER); x.upload.onprogress = e => toast(e.loaded < e.total ? `Versturen… ${e.loaded / e.total * 100 | 0}%` : 'Bijna klaar…'); x.onload = () => ok({ status: x.status, ok: x.status < 300, json: async () => JSON.parse(x.responseText) }); x.onerror = no; x.send(raw); });
const run = fn => async (...a) => { try { return await fn(...a); } catch (e) { toast(e.message || 'Er ging iets mis.'); } };
const who = id => S.members.find(m => m.id === id) || { id, name: 'Iemand', emoji: '👻' };
const groupOf = id => S.groups.find(g => g.id === -id);
const chatInfo = id => id > 0 ? who(id) : id < 0 ? groupOf(id) || { name: 'Groep', emoji: '⭐' } : { name: S.group_name, emoji: '🏠' };
// Zet de profielfoto van iemand neer, of anders het plaatje.
const face = (n, u) => { n.textContent = ''; if (!u.photo) { n.textContent = u.emoji; return n; } const i = new Image(); i.className = 'pf'; i.alt = ''; i.draggable = false; i.onerror = () => { n.textContent = u.emoji; }; i.src = '/media/' + u.photo; n.append(i); return n; };
const av = (e, c = '') => typeof e === 'object' ? face(el('span', 'av ' + c), e) : el('span', 'av ' + c, e);
const ago = d => { const m = Math.max(0, (Date.now() - new Date(d)) / 6e4); return m < 1 ? 'net' : m < 60 ? `${m | 0} min` : m < 1440 ? `${m / 60 | 0} u` : `${m / 1440 | 0} d`; };

// ---------- inloggen ----------
let reg = false; const invited = decodeURIComponent(location.hash.slice(1));
function auth(r) {
  reg = r; $('auth').hidden = false; $('app').hidden = true; $('regOnly').hidden = !r; $('abtn').textContent = r ? 'Account maken' : 'Inloggen';
  $('authText').textContent = r ? 'Alleen voor onze familie. Maak een account met de familiecode.' : 'Welkom terug.'; $('aswitch').textContent = r ? 'Ik heb al een account' : 'Ik ben nieuw hier'; $('apass').autocomplete = r ? 'new-password' : 'current-password';
}
$('aswitch').onclick = () => auth(!reg); $('acode').value = invited;
$('fauth').onsubmit = run(async e => {
  e.preventDefault(); $('abtn').disabled = true;
  try { await api(reg ? 'register' : 'login', { name: $('aname').value, password: $('apass').value, code: $('acode').value }); history.replaceState(null, '', '/'); $('apass').value = ''; await boot(); if (reg) profile(); } finally { $('abtn').disabled = false; }
});
async function boot() {
  try { S = await api('state'); } catch (e) { if (e.message.startsWith('Log')) return auth(!!invited); $('auth').hidden = false; auth(false); return toast(e.message); }
  $('auth').hidden = true; $('app').hidden = false; render(); go('camera'); connect(); if (mem('bijgewerkt') === '1') { mem('bijgewerkt', null); toast('Spookie is bijgewerkt'); } const to = new URLSearchParams(location.search).get('go'); if (to) { history.replaceState(null, '', '/'); jump(to); } if (pushState() === 'aan') turnOn(true).catch(() => {});
}

// ---------- live ----------
let ws, wait = 1000, rt;
function connect() { ws = new WebSocket(location.origin.replace(/^http/, 'ws') + '/ws'); ws.onopen = () => { wait = 1000; seen(); refresh(); games.reconnect(); };
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'call') return onCall(m); if (['w', 'game', 'draw', 'rooms'].includes(m.t)) return games.receive(m); if (m.t === 'calls') { if (S) { S.calls = m.calls; render(); } return; } if (m.t === 'note') { if (m.go !== 'chat' + chat && !V && !((games.active || tab === 'games') && m.go === 'games') && !phone.active) toast(`${m.title}: ${m.body}`, () => jump(m.go)); return; } refresh(); if (m.t === 'chat' && chat === m.with) loadChat(); };
  ws.onclose = () => { if (S) { refresh(); setTimeout(connect, wait); wait = Math.min(20000, wait * 2); } }; }
const seen = () => { if (ws?.readyState === 1) ws.send(document.hidden ? '0' : '1'); };
function refresh() { clearTimeout(rt); rt = setTimeout(async () => { try { const n = await api('state'); if (S) { S = n; render(); update(); } } catch {} }, 150); }

// ---------- automatisch bijwerken ----------
// Herladen haalt de nieuwe versie op. Alleen als er niets verloren kan gaan, en maar één keer per versie.
const mem = (k, v) => { try { return v === undefined ? sessionStorage.getItem(k) : v === null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch { return v === undefined ? 'geen' : null; } };
let touched = 0, ut; for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => { touched = Date.now(); }, true);
function update() {
  clearTimeout(ut); if (!S?.version || S.version === VER || mem('versie') === S.version || mem('versie') === 'geen') return;
  const busy = phone.active || games.active || rec || !$('edit').hidden || recording || sending || V || $('sheet').open || $('text').value.trim() || (!document.hidden && Date.now() - touched < 8000);
  if (busy) { ut = setTimeout(update, 3000); return; }
  mem('versie', S.version); mem('bijgewerkt', '1'); location.replace('/?go=' + (chat != null ? 'chat' + chat : tab));
}
setInterval(() => { if (S && !document.hidden) refresh(); }, 10 * 60e3);

// ---------- navigatie ----------
const cam = new Camera($('cam'), t => { $('camStatus').textContent = t; $('camStatus').hidden = !t; });
const camOn = () => !!S && !phone.active && !games.active && tab === 'camera' && !document.hidden && $('edit').hidden && $('chat').hidden && $('view').hidden;
const games = setupGames({ face, $, el, btn, fill: (b, ...k) => fill(b, ...k), av, api, who, me: () => S.me.id, toast, sheet, run, ws: () => ws, changed: () => syncCam() });
const phone = setupCalls({ face, api, who, chatInfo, toast, ice: () => S.ice, changed: () => { syncCam(); all('#spot video').forEach(v => v.pause()); if (!phone.active) refresh(); } });
function onCall(m) { if (m.kind === 'ring' && !phone.active) { if (recording) endRec(); stopRec(); player.pause(); work?.stop(); if ($('sheet').open) $('sheet').close(); if (V) endView(); } phone.receive(m); }
let was = false; function syncCam() { const on = camOn(); if (on && !was) cam.start(); if (!on && was) { if (recording) endRec(); cam.stop(); } was = on; }
document.addEventListener('visibilitychange', () => { seen(); syncCam(); if (document.hidden) all('#spot video').forEach(v => v.pause()); else { if (S) refresh(); watchSpot(); } });
function go(v) { tab = v; for (const n of ['camera', 'chats', 'stories', 'spot', 'games']) $('v-' + n).hidden = n !== v; all('#nav button').forEach(b => b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')); if (v === 'games') games.hub(); if (v === 'spot') loadSpot(); else { spotIO?.disconnect(); $('spot').replaceChildren(); } if (v !== 'camera') target = null; syncCam(); }
all('#nav button').forEach(b => { b.onclick = () => go(b.dataset.v); });
all('[data-close]').forEach(b => { b.onclick = () => { $(b.dataset.close).hidden = true; chat = null; stopRec(); player.pause(); refresh(); syncCam(); }; });

function render() {
  if ($('meBtn').key !== S.me.emoji + S.me.photo) { $('meBtn').key = S.me.emoji + S.me.photo; face($('meBtn'), S.me); }
  const unread = Object.fromEntries(S.unread.map(u => [u.sender, u])), last = Object.fromEntries(S.last.map(m => [m.other, m]));
  const n = S.unread.reduce((a, u) => a + u.n, S.group) + S.groups.reduce((a, g) => a + g.n, 0);
  if (chat < 0 && !groupOf(chat)) { chat = null; $('chat').hidden = true; stopRec(); toast('Je zit niet meer in deze groep.'); syncCam(); } badge('chats', n);
  const others = S.members.filter(m => m.id !== S.me.id).sort((a, b) => new Date(last[b.id]?.at || 0) - new Date(last[a.id]?.at || 0));
  const line = (m, u) => { if (u?.snap) return 'Nieuwe snap'; if (!m) return 'Zeg hallo'; const mine = m.from === S.me.id, p = m.to <= 0 && !mine ? who(m.from).name + ': ' : mine ? 'Jij: ' : ''; return (m.snap ? mine ? m.opened ? 'Snap geopend' : 'Snap verstuurd' : 'Snap bekeken' : p + (m.audio ? '🎤 Spraakbericht' : m.sticker ? 'Sticker' : m.body)) + ' · ' + ago(m.at); };
  const row = (id, e, name, m, u) => { const c = u?.n, live = callIn(id); return fill(btn('row' + (c ? ' new' : ''), '', () => openChat(id)), av(e), el('span', '', el('strong', '', name), el('small', '', live ? '📞 Gesprek bezig, tik om mee te doen' : line(m, u))), c ? el('span', 'badge', String(c)) : null); };
  navigator.setAppBadge?.(n).catch(() => {});
  const nag = !['aan', 'geen'].includes(pushState()) ? fill(btn('row nag', '', askPush), av('🔔'), el('span', '', el('strong', '', 'Zet meldingen aan'), el('small', '', 'Dan mis je geen snap, ook als de app dicht is'))) : null;
  $('chatList').replaceChildren(...(nag ? [nag] : []), row(0, '🏠', S.group_name, last[0], { n: S.group }), ...S.groups.slice().sort((a, b) => new Date(last[-b.id]?.at || 0) - new Date(last[-a.id]?.at || 0)).map(g => row(-g.id, g.emoji, g.name, last[-g.id], { n: g.n })), ...others.map(m => row(m.id, m, m.name, last[m.id], unread[m.id])));
  joinBar(); if (!others.length) { const d = el('div', 'empty', el('p', '', 'Je bent hier nog alleen. Stuur je familie de uitnodiging.')); d.append(btn('cta', 'Mensen toevoegen', invite)); $('chatList').append(d); }
  // verhalen
  const by = new Map(); for (const p of S.stories) by.set(p.author, [...(by.get(p.author) || []), p]);
  const mine = by.get(S.me.id), rest = [...by].filter(([a]) => a !== S.me.id).sort((a, b) => a[1].every(p => p.seen) - b[1].every(p => p.seen)); badge('stories', rest.filter(([, l]) => l.some(p => !p.seen)).length);
  const sr = (id, l) => fill(btn('row', '', () => story(id, l)), av(who(id), id !== S.me.id && l.some(p => !p.seen) ? 'ring' : 'old'), el('span', '', el('strong', '', id === S.me.id ? 'Mijn verhaal' : who(id).name), el('small', '', ago(l.at(-1).at) + ' · ' + l.length + (l.length === 1 ? ' snap' : ' snaps'))));
  $('storyList').replaceChildren(mine ? sr(S.me.id, mine) : fill(btn('row', '', () => go('camera')), av('➕'), el('span', '', el('strong', '', 'Mijn verhaal'), el('small', '', 'Zet er iets op, 24 uur te zien'))), ...rest.map(([a, l]) => sr(a, l)));
  if (!rest.length) $('storyList').append(el('p', 'empty', 'Nog geen verhalen van je familie.'));
}
const callIn = id => S.calls.find(c => c.chat === id && !c.joined.includes(S.me.id));
function joinBar() { const c = chat != null && callIn(chat), b = $('joinBar'); b.hidden = !c; if (!c) return; b.textContent = `${c.video ? '🎥' : '📞'} ${c.joined.map(i => who(i).name).join(', ')} ${c.joined.length > 1 ? 'zijn' : 'is'} aan het bellen. Doe mee`; b.onclick = () => { stopRec(); player.pause(); phone.join(c); }; }
const fill = (b, ...k) => { b.replaceChildren(...k.filter(Boolean)); return b; };
const badge = (v, n) => { const b = document.querySelector(`#nav [data-v=${v}] b`); b.hidden = !n; b.textContent = n > 99 ? '99+' : n; };

// ---------- camera ----------
FILTERS.forEach(([name, icon], i) => { const b = btn('', icon, () => { cam.pick(i); $('fname').textContent = i ? name : ''; all('#filters button').forEach((x, j) => x.setAttribute('aria-checked', i === j)); b.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }, name); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', !i); $('filters').append(b); });
$('flip').onclick = () => recording ? toast('Draaien kan niet tijdens een opname.') : cam.flip(); $('meBtn').onclick = () => profile();
let recording = false, hold, stopT, down = false; const sh = $('shutter');
const snapPhoto = run(async () => { if (!cam.s) return toast('De camera staat nog niet aan.'); edit(await cam.photo()); });
sh.onpointerdown = e => { if (e.button) return; down = true; sh.setPointerCapture(e.pointerId); hold = setTimeout(startRec, recording ? 1e6 : 350); };
const HINT = $('hint').textContent; let recI;
function startRec() { if (recording) return; if (!cam.s) return toast('De camera staat nog niet aan.'); if (!cam.mime) return toast('Video opnemen kan niet in deze browser.'); try { cam.record(); } catch { return toast('Video opnemen lukt niet op dit toestel.'); } recording = true; sh.classList.add('rec'); $('recBtn').textContent = '⏹️'; $('recBtn').setAttribute('aria-pressed', true); $('recBtn').setAttribute('aria-label', 'Stoppen met opnemen'); const t0 = Date.now(), f = () => { $('hint').textContent = `🔴 ${secs((Date.now() - t0) / 1000)} / ${secs(MAX_SEC)}`; }; $('hint').classList.add('on'); f(); recI = setInterval(f, 500); stopT = setTimeout(() => endRec(), MAX_SEC * 1000); }
$('recBtn').onclick = () => recording ? endRec() : startRec();
sh.onpointerup = () => { if (!down) return; down = false; clearTimeout(hold); if (recording) endRec(); else snapPhoto(); };
sh.onpointercancel = () => { down = false; clearTimeout(hold); if (recording) endRec(); };
sh.onclick = e => { if (e.detail === 0) recording ? endRec() : snapPhoto(); }; sh.oncontextmenu = e => e.preventDefault();
async function endRec(trash) { if (!recording) return; recording = down = false; clearTimeout(stopT); clearInterval(recI); $('hint').textContent = HINT; $('hint').classList.remove('on'); $('recBtn').textContent = '🎥'; $('recBtn').setAttribute('aria-pressed', false); $('recBtn').setAttribute('aria-label', 'Video opnemen'); sh.classList.remove('rec'); const b = await cam.finish(); if (trash) return; if (!b.size) return toast('De video is niet gelukt. Probeer het opnieuw.'); if (b.size < 30e6) return edit(b); try { await pickVideo(b, true); } catch (e) { toast(e.message); } }
$('gallery').onclick = () => $('file').click();
$('file').onchange = run(async () => { const f = $('file').files[0]; $('file').value = ''; if (!f) return; if (f.type.startsWith('video')) return pickVideo(f); let i; try { i = await createImageBitmap(f); } catch { throw new Error('Deze foto kan niet geopend worden.'); }
  const k = Math.min(1, 1600 / Math.max(i.width, i.height)), c = document.createElement('canvas'); c.width = i.width * k; c.height = i.height * k; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, c.width, c.height); x.drawImage(i, 0, 0, c.width, c.height); edit(await new Promise(r => c.toBlob(r, 'image/jpeg', .85)), true); });

let work = null;
async function pickVideo(f, own) {
  toast('Video openen…'); const d = await inspect(f); T.hidden = true; if (d.ready) { d.close(); return edit(d.ready, !own); }
  const long = !isFinite(d.sec) || d.sec > MAX_SEC + 1, bar = el('div', 'bar2', el('i')), p = el('p', '', 'Spookie maakt je video kleiner, zodat hij past. Laat de app open.' + (long && !own ? ' Alleen de eerste 3 minuten gaan mee.' : '')); let shut = false;
  const step = n => { bar.firstChild.style.width = n * 100 + '%'; }, done = b => { work = null; $('sheet').close(); if (!b.size) throw new Error('De video is niet gelukt. Probeer het opnieuw.'); edit(b, !own); }, fail = e => { work = null; if (e.message === 'stop') return; if ($('sheet').open) $('sheet').close(); throw e; };
  // Lukt de snelle manier niet, dan de langzame. Die moet met een tik beginnen.
  const go = btn('cta', 'Beginnen', run(async () => { go.hidden = true; bar.hidden = false; let q = 1; try { let b; for (;;) { try { const w = work = convert(d, cam.mime, step, q); b = await w.job; break; } catch (e) { if (e.message !== 'opnieuw' || shut) throw e; q *= Math.min(.6, 26e6 / d.guess); p.textContent = 'De video was nog te groot. Spookie maakt hem nu nog kleiner. Laat de app open.'; } } done(b); } catch (e) { fail(e); } })); go.hidden = true;
  sheet('Video klaarmaken', p, bar, go, btn('link', 'Annuleren', () => { if (!own || confirm('Je opname weggooien?')) $('sheet').close(); })); $('sheet').addEventListener('close', () => { shut = true; work?.stop(); setTimeout(() => d.close(), 1000); }, { once: true });
  let b; try { work = shrink(d, f, step); b = await work.job; } catch (e) { if (shut || e.message === 'stop') return fail(new Error('stop')); console.warn('klein maken', e.message); work = null; if (!cam.mime) return fail(new Error('Dit toestel kan deze video niet kleiner maken. Kies een kortere video.')); step(0); bar.hidden = true; go.hidden = false; p.textContent = `Je toestel maakt de video kleiner door hem af te spelen. Dat duurt net zo lang als de video zelf${isFinite(d.sec) ? ` (${secs(Math.min(d.sec, MAX_SEC))})` : ''}. Laat de app open.`; return; }
  done(b);
}

// ---------- bewerken ----------
let E = null; const COLORS = ['#ffffff', '#ff5a4d', '#ffc93c', '#43d17d', '#4fc3f7', '#1b1b1f'];
const visual = (src, mime, fit) => { const m = el(mime.startsWith('video') ? 'video' : 'img', 'fill'); if (m.tagName === 'VIDEO') { m.playsInline = true; m.loop = true; } else m.alt = 'Snap'; if (fit) m.style.objectFit = 'contain'; m.src = src; return m; };
// Zou er veel van de zijkanten afvallen? Laat dan alles zien, met een wazige rand eromheen.
function whole(m) { const v = m.tagName === 'VIDEO', f = () => { const w = v ? m.videoWidth : m.naturalWidth, h = v ? m.videoHeight : m.naturalHeight, b = m.parentElement; if (!w || !b?.clientWidth) return; const r = w / h / (b.clientWidth / b.clientHeight); if (Math.min(r, 1 / r) > .74) return; m.style.objectFit = 'contain'; m.classList.add('whole'); if (!v) { const i = new Image(); i.className = 'fill haze'; i.alt = ''; i.src = m.src; m.before(i); } }; if (v) m.addEventListener('loadedmetadata', f, { once: true }); else if (m.complete && m.naturalWidth) queueMicrotask(f); else m.addEventListener('load', f, { once: true }); return m; }
function edit(blob, fit) {
  const url = URL.createObjectURL(blob), m = visual(url, blob.type, fit), pen = el('canvas', 'pen'); E = { blob, url, m, pen, lines: [], color: COLORS[1], drawing: false, y: .5, cap: null };
  $('stage').replaceChildren(m, pen); $('edit').hidden = false; $('colors').hidden = $('eUndo').hidden = true; $('ePen').hidden = m.tagName === 'VIDEO'; $('ePen').setAttribute('aria-pressed', false); syncCam();
  $('eNext').textContent = target ? 'Stuur naar ' + who(target).name : 'Versturen naar…'; if (m.play) m.play().catch(() => { m.muted = true; m.play().catch(() => {}); });
  pen.width = pen.clientWidth * 2; pen.height = pen.clientHeight * 2; pen.style.pointerEvents = 'none';
  const at = e => { const r = pen.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };
  pen.onpointerdown = e => { pen.setPointerCapture(e.pointerId); E.lines.push({ c: E.color, p: [at(e)] }); E.down = true; paint(); }; pen.onpointermove = e => { if (E?.down) { E.lines.at(-1).p.push(at(e)); paint(); } }; pen.onpointerup = pen.onpointercancel = () => { if (E) E.down = false; $('eUndo').hidden = !E?.lines.length; };
}
function strokes(x, w, h, off = [0, 0], s = [w, h]) { x.lineCap = x.lineJoin = 'round'; for (const l of E.lines) { x.strokeStyle = l.c; x.lineWidth = s[0] * .018; x.beginPath(); l.p.forEach((p, i) => x[i ? 'lineTo' : 'moveTo'](off[0] + p[0] * s[0], off[1] + p[1] * s[1])); if (l.p.length === 1) x.lineTo(off[0] + l.p[0][0] * s[0] + .1, off[1] + l.p[0][1] * s[1]); x.stroke(); } }
const paint = () => { const c = E.pen, x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height); strokes(x, c.width, c.height); };
COLORS.forEach((c, i) => { const b = btn('', '', () => { E.color = c; all('#colors button').forEach(x => x.setAttribute('aria-pressed', x === b)); }, 'Kleur ' + (i + 1)); b.style.background = c; b.setAttribute('aria-pressed', i === 1); $('colors').append(b); });
$('ePen').onclick = () => { E.drawing = !E.drawing; $('ePen').setAttribute('aria-pressed', E.drawing); $('colors').hidden = !E.drawing; E.pen.style.pointerEvents = E.drawing ? 'auto' : 'none'; all('#colors button').forEach((b, i) => b.setAttribute('aria-pressed', COLORS[i] === E.color)); };
$('eUndo').onclick = () => { E.lines.pop(); paint(); $('eUndo').hidden = !E.lines.length; };
$('eText').onclick = () => { if (!E.cap) { const i = E.cap = el('input', 'cap'); i.maxLength = 120; i.setAttribute('aria-label', 'Tekst op je snap'); i.style.top = '50%'; let y0;
  i.onpointerdown = e => { y0 = e.clientY; }; i.onpointermove = e => { if (y0 == null || !e.buttons || Math.abs(e.clientY - y0) < 6) return; i.setPointerCapture(e.pointerId); const r = $('stage').getBoundingClientRect(); E.y = Math.min(.85, Math.max(.15, (e.clientY - r.top) / r.height)); i.style.top = E.y * 100 + '%'; }; i.onpointerup = () => { y0 = null; };
  i.onkeydown = e => { if (e.key === 'Enter') i.blur(); }; i.onblur = () => { if (!i.value.trim()) { i.remove(); if (E) E.cap = null; } }; $('stage').append(i); } E.cap.focus(); };
function closeEdit() { if (!E) return; E.m.pause?.(); URL.revokeObjectURL(E.url); E = null; $('stage').replaceChildren(); $('edit').hidden = true; syncCam(); }
$('eClose').onclick = () => { closeEdit(); };
async function bake() { if (!E.lines.length) return E.blob; const m = E.m, r = E.pen.getBoundingClientRect(), c = document.createElement('canvas'), w = c.width = m.naturalWidth, h = c.height = m.naturalHeight, x = c.getContext('2d'); x.drawImage(m, 0, 0);
  const k = (m.style.objectFit === 'contain' ? Math.max : Math.min)(w / r.width, h / r.height), s = [r.width * k, r.height * k]; strokes(x, w, h, [(w - s[0]) / 2, (h - s[1]) / 2], s); return new Promise(ok => c.toBlob(ok, 'image/jpeg', .87)); }
// Laatste controle voor het versturen: is de video toch te groot, dan wordt hij hier nog kleiner gemaakt.
async function fits(b) { if (b.size <= 34e6) return b; const d = await inspect(b); try { work = shrink(d, b, n => toast(`Video kleiner maken… ${n * 100 | 0}%`)); return await work.job; } catch { throw new Error('Deze video kan niet klein genoeg gemaakt worden. Film een kortere video.'); } finally { work = null; d.close(); } }
let sending = false; async function deliver(to, story, spotlight) { if (sending) return; sending = true; toast('Versturen…');
  try { const caption = E.cap?.value.trim() || '', y = E.y, { id } = await api('media', 0, await fits(await bake())); await api('snap', { media: id, to, story, spotlight, caption, y }); $('sheet').close(); closeEdit(); const back = target; target = null; toast('Verstuurd'); refresh(); if (back) openChat(back); } finally { sending = false; } }
$('eNext').onclick = run(async () => { if (target) return deliver([target], false, false); const pick = new Set();
  const row = (k, e, n, sub) => { const b = fill(btn('row', '', () => { pick.has(k) ? pick.delete(k) : pick.add(k); b.setAttribute('aria-checked', pick.has(k)); send.disabled = !pick.size; }), av(e), el('span', '', el('strong', '', n), sub ? el('small', '', sub) : null), el('span', 'check')); b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', false); return b; };
  const others = S.members.filter(m => m.id !== S.me.id), people = others.map(m => row(m.id, m, m.name)), teams = S.groups.map(g => row('g' + g.id, g.emoji, g.name, 'Iedereen in deze groep')), send = btn('cta', 'Versturen', run(async () => { send.disabled = true; try { await deliver([...new Set([...pick].flatMap(k => Number.isInteger(k) ? k : String(k)[0] === 'g' ? S.groups.find(g => 'g' + g.id === k)?.members.filter(i => i !== S.me.id) || [] : []))], pick.has('story'), pick.has('spot')); } finally { send.disabled = !pick.size; } })); send.disabled = true;
  sheet('Versturen naar', row('story', '🌙', 'Mijn verhaal', 'De familie ziet het 24 uur'), row('spot', '🔦', 'Spotlight', 'Blijft staan voor de hele familie'), el('h3', '', 'Eén keer te bekijken door'), ...teams, ...(people.length ? people : [el('p', '', 'Nog niemand. Nodig eerst je familie uit.')]), people.length > 1 ? btn('small', 'Iedereen kiezen', () => people.forEach(b => b.getAttribute('aria-checked') === 'false' && b.click())) : null, el('div', 'stick', send)); send.style.width = '100%'; });
function sheet(title, ...k) { const d = $('sheet'); const h = el('h2', '', title); h.tabIndex = -1; h.autofocus = true; h.style.outline = 'none'; d.replaceChildren(h, ...k.filter(Boolean), T); if (!d.open) d.showModal(); d.scrollTop = 0; }
$('sheet').onclick = e => { if (e.target === $('sheet') && e.clientY < $('sheet').getBoundingClientRect().top) $('sheet').close(); }; $('sheet').onclose = () => document.body.append(T);

// ---------- chat ----------
const openChat = run(async id => { chat = id; stopRec(); player.pause(); $('chatName').textContent = chatInfo(id).name; $('chatCam').hidden = id <= 0; $('chatInfo').hidden = id >= 0; joinBar(); $('msgs').replaceChildren(); $('chat').hidden = false; syncCam(); await loadChat(); });
async function loadChat() { const id = chat, list = await api('chat', { with: id }); if (chat !== id) return; const M = $('msgs'), low = !M.children.length || M.scrollHeight - M.scrollTop - M.clientHeight < 140; let prev;
  M.replaceChildren(...list.map(m => { const mine = m.from === S.me.id, t = el('time', '', new Date(m.at).toLocaleString('nl', { ...(Date.now() - new Date(m.at) > 72e6 && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit' })); let b;
    if (m.snap) { const what = m.snap.startsWith('video') ? 'video' : 'foto'; if (!mine && m.media) { b = btn('b snap open', '', () => openSnap(m)); b.append(`Tik om de ${what} te bekijken`, t); } else b = el('div', 'b snap' + (mine ? ' ik' : ''), mine ? m.opened ? '👀 Geopend' : `📤 ${what === 'video' ? 'Video' : 'Foto'} verstuurd` : 'Snap bekeken', t); }
    else { b = el('div', 'b' + (mine ? ' ik' : '') + (m.sticker ? ' stick2' : '')); if (id <= 0 && !mine && prev !== m.from) b.append(el('b', '', who(m.from).name)); b.append(m.audio ? voice(m) : m.sticker ? stickerImg(m.sticker) : m.body, t); }
    if (mine || (S.me.admin && !id)) { b.tabIndex = 0; b.setAttribute('role', 'button'); b.onclick = run(async () => { if (getSelection().toString() || !confirm(mine ? 'Dit bericht verwijderen voor iedereen?' : `Bericht van ${who(m.from).name} verwijderen?`)) return; await api('unsend', { id: m.id }); await loadChat(); }); b.onkeydown = e => { if (e.key === 'Enter' && e.target === b) b.click(); }; } prev = m.from; return b; }));
  if (!list.length) M.append(el('p', 'empty', id > 0 ? 'Nog geen berichten. Stuur een snap of zeg hallo.' : id ? 'Deze groep is nieuw. Zeg hallo!' : 'Hier praat je met de hele familie.')); if (low) M.scrollTop = 1e9; refresh(); }
$('say').onsubmit = run(async e => { e.preventDefault(); const t = $('text'), v = t.value.trim(), id = chat; if (!v) return; t.value = ''; grow(); try { await api('message', { to: id, body: v }); await loadChat(); $('msgs').scrollTop = 1e9; } catch (x) { if (!t.value) { t.value = v; grow(); } throw x; } });
const sayBtns = () => { const v = !!$('text').value.trim(); $('mic').hidden = v; $('sendBtn').hidden = !v; };
const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = t.scrollHeight + 4 + 'px'; sayBtns(); }; $('text').oninput = () => { grow(); sayBtns(); }; $('text').onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer:fine)').matches) { e.preventDefault(); $('say').requestSubmit(); } };
const ring = video => { if (chat == null) return; stopRec(); player.pause(); const c = callIn(chat); if (c) return phone.join(c); if (chat <= 0 && !confirm(`${chatInfo(chat).name} bellen? Bij iedereen gaat de telefoon.`)) return; phone.start(chat, video); };
$('chatCall').onclick = () => ring(false); $('chatVideo').onclick = () => ring(true);
$('chatCam').onclick = () => { const t = chat; chat = null; $('chat').hidden = true; go('camera'); target = t; toast('Maak een snap voor ' + who(t).name); };

// ---------- spraakberichten ----------
const player = new Audio(); let playing = null; const secs = s => `${s / 60 | 0}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function drawPlayer() { all('.voice').forEach(v => { const on = +v.dataset.id === playing, d = +v.dataset.dur; v.firstChild.textContent = on && !player.paused ? '⏸' : '▶'; v.firstChild.setAttribute('aria-label', on && !player.paused ? 'Pauze' : 'Afspelen'); v.querySelector('i').style.width = (on ? Math.min(100, player.currentTime / d * 100) : 0) + '%'; v.lastChild.textContent = secs(on ? player.currentTime : d); }); }
for (const e of ['timeupdate', 'play', 'pause']) player.addEventListener(e, drawPlayer); player.onended = () => { playing = null; drawPlayer(); };
function voice(m) { const b = btn('vplay', '▶', e => { e.stopPropagation(); if (playing === m.id) return player.paused ? player.play().catch(() => {}) : player.pause(); playing = m.id; player.src = '/media/' + m.media; player.play().catch(e => { if (e.name !== 'AbortError') { playing = null; drawPlayer(); toast('Dit spraakbericht speelt niet af op dit toestel.'); } }); }, 'Afspelen'), v = el('div', 'voice', b, el('span', '', el('i')), el('small', '', '')); v.dataset.id = m.id; v.dataset.dur = Math.max(1, m.dur || 1); queueMicrotask(drawPlayer); return v; }
let rec = null;
const recMime = () => ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => window.MediaRecorder?.isTypeSupported(t));
$('mic').onclick = run(async () => { if (rec || phone.active) return; const mime = recMime(); if (!mime || !navigator.mediaDevices) throw new Error('Opnemen kan niet in deze browser.'); player.pause(); const my = rec = { chat, parts: [] }; let s;
  try { s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch { if (rec === my) rec = null; throw new Error('Geef Spookie toestemming voor de microfoon om een spraakbericht te maken.'); }
  if (rec !== my) return s.getTracks().forEach(t => t.stop()); my.s = s; const r = my.r = new MediaRecorder(s, { mimeType: mime, audioBitsPerSecond: 32000 }); r.ondataavailable = e => e.data.size && my.parts.push(e.data); r.start(1000); my.t0 = Date.now(); $('recBar').hidden = false; $('say').hidden = true;
  const f = () => { const t = (Date.now() - my.t0) / 1000; $('recTime').textContent = secs(t); if (t >= 180) sendRec(); }; f(); my.i = setInterval(f, 250); });
function stopRec() { const my = rec; rec = null; if (!my) return null; clearInterval(my.i); $('recBar').hidden = true; $('say').hidden = false; if (!my.r) return null; my.dur = (Date.now() - my.t0) / 1000; const end = new Promise(ok => { my.r.onstop = ok; }); if (my.r.state !== 'inactive') my.r.stop(); my.s.getTracks().forEach(t => t.stop()); my.end = end; return my; }
const sendRec = run(async () => { const my = stopRec(); if (!my) return; if (my.dur < .7) return toast('Dat was te kort. Praat wat langer.'); await my.end; const b = new Blob(my.parts, { type: my.r.mimeType.split(';')[0] }); if (!b.size) throw new Error('De opname is niet gelukt.'); toast('Versturen…'); const { id } = await api('media', 0, b); await api('message', { to: my.chat, audio: id, dur: my.dur }); T.hidden = true; if (chat === my.chat) { await loadChat(); $('msgs').scrollTop = 1e9; } });
$('recSend').onclick = sendRec; $('recStop').onclick = () => { stopRec(); }; document.addEventListener('visibilitychange', () => { if (document.hidden && rec) { stopRec(); toast('De opname is gestopt.'); } });

// ---------- stickers ----------
$('stk').onclick = () => stickers();
function stickers(del) { const to = chat, send = id => run(async () => { $('sheet').close(); await api('message', { to, sticker: id }); if (chat === to) { await loadChat(); $('msgs').scrollTop = 1e9; } });
  const grid = (l, f) => el('div', 'stickers', ...l.map(id => { const i = stickerImg(id), b = btn('', '', f(id), i.alt); i.alt = ''; b.append(i); return b; })), own = S.stickers.filter(s => !del || s.u === S.me.id || S.me.admin).map(s => 'm:' + s.media);
  const wipeOne = id => run(async () => { if (!confirm('Deze sticker verwijderen voor iedereen?')) return; await api('delsticker', { media: id.slice(2) }); S = await api('state'); render(); stickers(S.stickers.length > 0); });
  if (del) return sheet('Tik op een sticker om die weg te halen', own.length ? grid(own, wipeOne) : el('p', '', 'Je hebt geen eigen stickers.'), btn('cta', 'Klaar', () => stickers()));
  sheet('Stickers', el('h3', '', 'Van de familie'), own.length ? grid(own, send) : el('p', '', 'Maak stickers van je eigen foto\'s. Iedereen in de familie kan ze gebruiken.'), el('div', 'acts', btn('small', '➕ Sticker van foto', () => $('stkFile').click()), own.length ? btn('small', 'Weghalen', () => stickers(true)) : null), el('h3', '', 'Spookie'), grid(STICKERS.map(s => s.id), send), btn('link', 'Sluiten', () => $('sheet').close())); }
$('stkFile').onchange = run(async () => { const f = $('stkFile').files[0]; $('stkFile').value = ''; if (!f) return; let b; try { b = await makeSticker(f); } catch { throw new Error('Deze foto kan niet geopend worden.'); } const { id } = await api('media', 0, b); await api('addsticker', { media: id }); S = await api('state'); render(); if (chat != null) stickers(); toast('Sticker gemaakt'); });

// ---------- eigen groepen ----------
const GEMO = ['⭐', '👯', '👨‍👩‍👧', '⚽', '🎮', '🍕', '🎂', '🏖️', '🎵', '📚', '🏋️', '🤫', '💖', '🐾', '🚗', '🕌'];
$('newGroup').onclick = () => groupForm(null); $('chatInfo').onclick = () => groupInfo(groupOf(chat));
function groupForm(g) { const others = S.members.filter(m => m.id !== S.me.id); if (!others.length) return toast('Nodig eerst je familie uit.'); const pick = new Set(g ? g.members.filter(i => i !== S.me.id) : []); let emoji = g?.emoji || GEMO[0];
  const f = el('form'), l = el('label', '', 'Naam van de groep'), i = el('input'); i.id = l.htmlFor = 'gname'; i.maxLength = 30; i.required = true; i.value = g?.name || ''; const e = el('div', 'emoji'); for (const x of GEMO) { const b = btn('', x, () => { emoji = x; [...e.children].forEach(c => c.setAttribute('aria-pressed', c === b)); }, 'Plaatje ' + x); b.setAttribute('aria-pressed', x === emoji); e.append(b); }
  const ok = el('button', 'cta', g ? 'Opslaan' : 'Groep maken'), P = others.map(m => { const b = fill(btn('row', '', () => { pick.has(m.id) ? pick.delete(m.id) : pick.add(m.id); b.setAttribute('aria-checked', pick.has(m.id)); ok.disabled = !pick.size; }), av(m), el('span', '', el('strong', '', m.name)), el('span', 'check')); b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', pick.has(m.id)); return b; }); ok.disabled = !pick.size;
  f.append(l, i, el('h3', '', 'Plaatje'), e, el('h3', '', 'Wie doet mee?'), ...P, el('div', 'stick', ok)); f.onsubmit = run(async ev => { ev.preventDefault(); ok.disabled = true; try { const { id } = await api('groupsave', { id: g?.id, name: i.value, emoji, members: [...pick] }); S = await api('state'); render(); $('sheet').close(); openChat(-id); toast(g ? 'Groep aangepast' : 'Groep gemaakt'); } finally { ok.disabled = false; } }); sheet(g ? 'Groep aanpassen' : 'Nieuwe groep', f, btn('link', 'Annuleren', () => $('sheet').close())); }
function groupInfo(g) { if (!g) return; const mine = g.owner === S.me.id, bye = (all, q) => run(async () => { if (!confirm(q)) return; await api('groupleave', { id: g.id, all }); chat = null; $('sheet').close(); $('chat').hidden = true; S = await api('state'); render(); syncCam(); });
  sheet(`${g.emoji} ${g.name}`, el('p', '', 'Alleen deze mensen zien wat hier staat.'), ...g.members.map(i => el('div', 'row', av(who(i)), el('span', '', el('strong', '', who(i).name + (i === S.me.id ? ' (jij)' : '')), i === g.owner ? el('small', '', 'Maker') : null))), el('div', 'acts', mine ? btn('small', 'Aanpassen', () => groupForm(g)) : null, btn('small', 'Groep verlaten', bye(false, 'Deze groep verlaten?')), mine ? btn('small warn', 'Groep verwijderen', bye(true, 'De groep en alle berichten verwijderen voor iedereen?')) : null), btn('cta', 'Sluiten', () => $('sheet').close())); }

// ---------- bekijken ----------
let V = null;
function show(items, onEnd) { V = { items, i: 0, onEnd }; $('bars').replaceChildren(...items.map(() => el('i'))); $('view').hidden = false; syncCam(); step(0); }
async function step(d) { if (!V) return; const n = V.i + d; if (n >= V.items.length) return endView(); V.i = Math.max(0, n); const it = V.items[V.i], my = V, tok = V.tok = {}; cancelAnimationFrame(V.raf); wipe();
  [...$('bars').children].forEach((b, i) => { b.className = i < V.i ? 'done' : i === V.i ? 'now' : ''; b.style.removeProperty('--p'); }); const p = who(it.author); $('vhead').replaceChildren(av(p), el('span', '', `${p.name} · ${ago(it.at)}`)); $('vfoot').replaceChildren(...(it.foot || []));
  let url; const slow = setTimeout(() => V?.tok === tok && toast('Laden…'), 1200); try { if (it.foot && it.mime.startsWith('video')) url = '/media/' + it.media; else { const r = await fetch('/media/' + it.media); if (!r.ok) throw 0; url = URL.createObjectURL(await r.blob()); } } catch { if (V === my && V.tok === tok) { toast('Deze snap is er niet meer.'); endView(); } return; }
  finally { clearTimeout(slow); }
  if (V !== my || V.tok !== tok) return URL.revokeObjectURL(url); V.url = url; const m = visual(url, it.mime); m.loop = false; $('vstage').replaceChildren(m); whole(m); if (it.caption) { const c = el('div', 'cap', it.caption); c.style.top = it.y * 100 + '%'; $('vstage').append(c); }
  it.onshow?.(); const video = m.tagName === 'VIDEO'; let t0 = 0; if (video) { m.onended = () => V?.tok === tok && step(1); m.onerror = () => toast('Deze video speelt niet af op dit toestel.'); m.play().catch(() => { m.muted = true; m.play().catch(() => {}); }); }
  const tick = t => { if (V !== my || V.tok !== tok) return; t0 ||= t; const dur = video ? 0 : 6000, k = video ? m.duration > 0 && isFinite(m.duration) ? m.currentTime / m.duration : 0 : $('sheet').open ? (t0 = t - V.at * dur, V.at) : (t - t0) / dur; V.at = k; $('bars').children[V.i].style.setProperty('--p', Math.min(100, k * 100) + '%'); if (!video && k >= 1) return step(1); V.raf = requestAnimationFrame(tick); }; V.raf = requestAnimationFrame(tick); }
function wipe() { all('#vstage video').forEach(v => v.pause()); $('vstage').replaceChildren(); if (V?.url) { URL.revokeObjectURL(V.url); V.url = null; } }
function endView() { if (!V) return; cancelAnimationFrame(V.raf); wipe(); const f = V.onEnd; V = null; $('view').hidden = true; syncCam(); refresh(); f?.(); }
document.querySelector('.next').onclick = () => step(1); document.querySelector('.prev').onclick = () => step(-1); $('vClose').onclick = endView; addEventListener('keydown', e => { if (!V || $('sheet').open) return; if (e.key === 'Escape') endView(); if (e.key === 'ArrowRight') step(1); if (e.key === 'ArrowLeft') step(-1); });
const openSnap = m => show([{ author: m.from, at: m.at, media: m.media, mime: m.snap, caption: m.caption, y: m.y, onshow: () => api('open', { id: m.id }).catch(() => {}) }], () => chat != null && loadChat().catch(() => {}));
const canDel = p => p.author === S.me.id || S.me.admin;
const del = (p, after) => run(async () => { if (!confirm('Dit bericht verwijderen?')) return; await api('remove', { id: p.id }); after(); toast('Verwijderd'); });
function story(id, l) { const first = l.findIndex(p => !p.seen), order = id === S.me.id || first < 1 ? l : [...l.slice(first)];
  show(order.map(p => ({ ...p, onshow: () => p.author !== S.me.id && !p.seen && api('seen', { id: p.id }).catch(() => {}), foot: [p.author === S.me.id ? btn('small', '👀 Gezien door', run(async () => { const v = await api('viewers', { id: p.id }); sheet('Gezien door', ...(v.length ? v.map(u => el('div', 'row', av(who(u)), el('span', '', el('strong', '', who(u).name)))) : [el('p', '', 'Nog niemand.')]), btn('cta', 'Sluiten', () => $('sheet').close())); })) : null, canDel(p) ? btn('small', '🗑️ Verwijderen', del(p, endView)) : null].filter(Boolean) }))); }

// ---------- spotlight ----------
let spotIO, spotEnd, spotBusy, sound = false;
async function loadSpot() { spotIO?.disconnect(); $('spot').replaceChildren(); spotEnd = false; spotBusy = false; spotIO = new IntersectionObserver(es => es.forEach(e => { e.target.on = e.intersectionRatio > .6; watchSpot(); if (e.target.on && e.target === $('spot').lastElementChild) moreSpot(); }), { root: $('spot'), threshold: [0, .6, 1] }); await moreSpot(); }
const watchSpot = () => all('#spot article').forEach(a => { const v = a.querySelector('video'); if (!v) return; if (a.on && !document.hidden) { v.muted = !sound; v.play().catch(() => {}); } else v.pause(); });
const moreSpot = run(async () => { if (spotBusy || spotEnd) return; spotBusy = true; try { const before = +($('spot').lastElementChild?.dataset.id || 0), list = await api('spotlight', { before }); if (tab !== 'spot') return; if (list.length < 12) spotEnd = true;
  for (const p of list) { const a = el('article'), m = visual('/media/' + p.media, p.mime), u = who(p.author); a.dataset.id = p.id; if (m.tagName === 'VIDEO') { m.preload = 'metadata'; m.muted = true; m.onclick = () => { sound = !sound; watchSpot(); toast(sound ? 'Geluid aan' : 'Geluid uit'); }; } else m.loading = 'lazy';
    const n = el('span', '', String(p.likes)), h = btn('round', p.liked ? '❤️' : '🤍', run(async () => { const r = await api('like', { id: p.id, on: !p.liked }); p.liked = !p.liked; h.textContent = p.liked ? '❤️' : '🤍'; h.setAttribute('aria-pressed', p.liked); h.style.background = '#10231fb3'; n.textContent = r.likes; }), 'Leuk vinden'), side = el('div', 'spside', el('div', '', h, n)); if (canDel(p)) side.append(btn('round', '🗑️', del(p, loadSpot), 'Verwijderen'));
    a.append(m); whole(m); if (p.caption) { const c = el('div', 'cap', p.caption); c.style.top = p.y * 100 + '%'; c.style.pointerEvents = 'none'; a.append(c); } if (m.tagName === 'VIDEO') { const s = el('input', 'seek'); s.type = 'range'; s.max = 1000; s.value = 0; s.hidden = true; s.setAttribute('aria-label', 'Doorspoelen'); m.ontimeupdate = () => { const ok = isFinite(m.duration) && m.duration > 8; s.hidden = !ok; if (ok && !s.busy) s.value = m.currentTime / m.duration * 1000; }; s.oninput = () => { s.busy = true; m.currentTime = s.value / 1000 * m.duration; }; s.onchange = () => { s.busy = false; }; a.append(s); } a.append(el('div', 'spinfo', av(u), el('span', '', `${u.name} · ${ago(p.at)}`)), side); $('spot').append(a); spotIO.observe(a); }
  if (!$('spot').children.length) { const d = el('div', 'empty', el('p', '', 'Spotlight is nog leeg. Zet er als eerste een foto of video op.')); d.append(btn('cta', 'Naar de camera', () => go('camera'))); $('spot').append(d); } } finally { spotBusy = false; } });

// ---------- meldingen ----------
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const store = (k, v) => { try { return v === undefined ? localStorage.getItem(k) : localStorage.setItem(k, v); } catch { return null; } };
function pushState() { if (!S?.vapid) return 'geen'; if (!('PushManager' in window) || !('serviceWorker' in navigator) || !('Notification' in window)) return ios ? 'installeer' : 'geen'; if (Notification.permission === 'denied') return 'geblokkeerd'; return Notification.permission === 'granted' && store('push') === '1' ? 'aan' : 'uit'; }
async function turnOn(quiet) {
  if (!quiet && await Notification.requestPermission() !== 'granted') throw new Error('Je hebt meldingen niet toegestaan.');
  await navigator.serviceWorker.register('/sw.js'); const r = await navigator.serviceWorker.ready, raw = atob(S.vapid.replace(/-/g, '+').replace(/_/g, '/'));
  const sub = await r.pushManager.getSubscription() || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, c => c.charCodeAt(0)) });
  await api('subscribe', sub.toJSON()); store('push', '1');
}
const askPush = run(async () => { const st = pushState(), close = () => btn('cta', 'Oké', () => $('sheet').close());
  if (st === 'installeer') return sheet('Eerst op je beginscherm', el('p', '', 'Op een iPhone werken meldingen alleen als Spookie op je beginscherm staat. Tik in Safari op Deel, kies "Zet op beginscherm", open Spookie daar en zet dan meldingen aan. Je hebt iOS 16.4 of nieuwer nodig.'), close());
  if (st === 'geblokkeerd') return sheet('Meldingen zijn geblokkeerd', el('p', '', 'Zet meldingen voor Spookie weer aan in de instellingen van je telefoon of browser, en open de app daarna opnieuw.'), close());
  if (st === 'aan') { await api('unsubscribe'); store('push', '0'); toast('Meldingen uit'); } else { try { await turnOn(); } catch (e) { render(); throw e.name === 'AbortError' ? new Error('Aanzetten is niet gelukt. Probeer het opnieuw.') : e; } toast('Meldingen aan'); }
  render(); if ($('sheet').open) profile(); });
function jump(g) { if (!S || phone.active || !$('edit').hidden) return; if ($('sheet').open) $('sheet').close(); if (V) endView(); if (games.active) games.close(); stopRec(); chat = null; $('chat').hidden = true; const m = /^chat(-?\d+)$/.exec(g); if (m) { go('chats'); if (+m[1] !== S.me.id) openChat(+m[1]); } else if (['chats', 'stories', 'spot', 'games'].includes(g)) go(g); }
navigator.serviceWorker?.addEventListener('message', e => jump(e.data?.go));

// ---------- profiel en uitnodigen ----------
const EMO = ['👻', '🦊', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄', '🐝', '🦋', '🐢', '🐧', '🌻', '🌙', '⚽', '🎮', '🎧', '👑', '🧕', '👵', '👴', '👩', '👨', '👧', '👦', '👶'];
const invite = run(async () => { const url = location.origin + '/#' + S.code, text = 'Kom bij onze familie op Spookie!'; if (navigator.share) { try { return await navigator.share({ title: 'Spookie', text, url }); } catch (e) { if (e.name === 'AbortError') return; } } try { await navigator.clipboard.writeText(url); toast('Uitnodigingslink gekopieerd'); } catch { prompt('Kopieer deze link:', url); } });
all('[data-invite]').forEach(b => { b.onclick = invite; });
const field = (label, value, max, save, ok) => { const f = el('form', 'field'), i = el('input'), id = 'f' + Math.random().toString(36).slice(2), l = el('label', '', label); i.id = l.htmlFor = id; i.value = value; i.maxLength = max; f.append(l, el('div', '', i, el('button', 'small', 'Opslaan'))); f.onsubmit = run(async e => { e.preventDefault(); await save(i.value); i.blur(); toast(ok); S = await api('state'); render(); }); return f; };
const back = () => btn('link', 'Terug', profile);
const danger = async (name, data, vraag, klaar) => { if (!confirm(vraag)) return; await api(name, data); S = await api('state'); render(); toast(klaar); profile(); };
function profile() {
  const e = el('div', 'emoji'); for (const x of EMO) { const b = btn('', x, run(async () => { await api('profile', { emoji: x }); S.me.emoji = x; render(); [...e.children].forEach(c => c.setAttribute('aria-pressed', c === b)); }), 'Avatar ' + x); b.setAttribute('aria-pressed', x === S.me.emoji); e.append(b); }
  const out = run(async () => { await api('logout'); S = null; location.reload(); }), st = pushState();
  const pic = av(S.me, 'big'), photo = [el('div', 'mypic', pic, el('div', 'acts', btn('small', S.me.photo ? 'Andere foto' : 'Profielfoto kiezen', () => $('pfFile').click()), S.me.photo ? btn('small', 'Weghalen', run(async () => { if (!confirm('Je profielfoto weghalen?')) return; await api('photo'); S = await api('state'); render(); profile(); })) : null))];
  sheet('Instellingen', ...photo, field('Je naam', S.me.name, 20, v => api('rename', { name: v }), 'Naam gewijzigd'), S.me.photo ? null : el('h3', '', 'Of kies een plaatje'), S.me.photo ? null : e,
    el('h3', '', 'Je account'), el('div', 'acts', st === 'geen' ? null : btn('small', st === 'aan' ? 'Meldingen uitzetten' : 'Meldingen aanzetten', askPush), btn('small', 'Wachtwoord wijzigen', passwd), btn('small', 'Uitloggen', out), S.me.owner ? null : btn('small warn', 'Account verwijderen', leave)),
    ...(S.me.admin ? [el('h3', '', 'Beheer'), fill(btn('row', '', familySettings), av('🏠'), el('span', '', el('strong', '', 'Familie-instellingen'), el('small', '', 'Uitnodigen, familiecode, groepschat, opslag')), el('span', '', '›'))] : []),
    el('h3', '', `Familie (${S.members.length})`), ...S.members.map(m => { const can = S.me.admin && m.id !== S.me.id && (!m.admin || S.me.owner), k = [av(m), el('span', '', el('strong', '', m.name + (m.id === S.me.id ? ' (jij)' : '')), m.admin ? el('small', '', m.owner ? 'Eigenaar' : 'Beheerder') : null), can ? el('span', '', '›') : null]; return can ? fill(btn('row', '', () => manage(m.id)), ...k) : el('div', 'row', ...k); }),
    S.open ? el('div', 'acts', btn('small', 'Mensen toevoegen', invite)) : null, btn('cta', 'Klaar', () => $('sheet').close())); }
// Foto schuiven en vergroten tot die goed in het rondje staat.
$('pfFile').onchange = run(async () => { const f = $('pfFile').files[0]; $('pfFile').value = ''; if (!f) return; let b; try { b = await createImageBitmap(f); } catch { throw new Error('Deze foto kan niet geopend worden.'); }
  const N = 480, c = el('canvas', 'crop'), x = c.getContext('2d'), z = el('input'), l = el('label', '', 'Groter of kleiner'); c.width = c.height = N; z.type = 'range'; z.min = 1; z.max = 4; z.step = .01; z.value = 1; z.id = l.htmlFor = 'pfz'; const min = N / Math.min(b.width, b.height); let cx = b.width / 2, cy = b.height / 2, last = null;
  const draw = () => { const k = min * z.value, h = N / 2 / k; cx = Math.min(b.width - h, Math.max(h, cx)); cy = Math.min(b.height - h, Math.max(h, cy)); x.fillStyle = '#fff'; x.fillRect(0, 0, N, N); x.drawImage(b, cx - h, cy - h, h * 2, h * 2, 0, 0, N, N); }; z.oninput = draw; draw();
  c.onpointerdown = e => { c.setPointerCapture(e.pointerId); last = [e.clientX, e.clientY]; }; c.onpointermove = e => { if (!last) return; const k = c.clientWidth / N * min * z.value; cx -= (e.clientX - last[0]) / k; cy -= (e.clientY - last[1]) / k; last = [e.clientX, e.clientY]; draw(); }; c.onpointerup = c.onpointercancel = () => { last = null; };
  const ok = btn('cta', 'Opslaan', run(async () => { ok.disabled = true; try { const { id } = await api('media', 0, await new Promise(r => c.toBlob(r, 'image/jpeg', .86))); await api('photo', { media: id }); S = await api('state'); render(); profile(); toast('Profielfoto opgeslagen'); } finally { ok.disabled = false; } }));
  sheet('Je profielfoto', el('p', '', 'Sleep de foto tot je er goed op staat.'), c, l, z, ok, back()); });
function manage(id) { const m = who(id); sheet(m.name, field('Naam', m.name, 20, v => api('edituser', { user: id, name: v }), 'Naam gewijzigd'), el('h3', '', 'Toegang'), el('div', 'acts',
  S.me.owner ? btn('small', m.admin ? 'Beheerder af' : 'Beheerder maken', run(async () => { await api('setadmin', { user: id, on: !m.admin }); S = await api('state'); render(); toast(m.admin ? `${m.name} is geen beheerder meer` : `${m.name} is nu beheerder`); manage(id); })) : null,
  m.photo ? btn('small', 'Profielfoto weghalen', run(async () => { if (!confirm(`De profielfoto van ${m.name} weghalen?`)) return; await api('photo', { user: id }); S = await api('state'); render(); manage(id); toast('Foto weggehaald'); })) : null,
  btn('small', 'Tijdelijk wachtwoord maken', run(async () => { if (!confirm(`${m.name} wordt overal uitgelogd en krijgt een nieuw wachtwoord. Doorgaan?`)) return; const { temp } = await api('reset', { user: id }); sheet('Tijdelijk wachtwoord', el('p', '', `Geef dit door aan ${m.name}. Je ziet het maar één keer:`), el('h2', '', temp), btn('cta', 'Klaar', profile)); })),
  btn('small warn', 'Verwijderen uit de familie', run(() => danger('kick', { user: id }, `${m.name} verwijderen? Alle foto's en berichten van ${m.name} gaan ook weg.`, m.name + ' is verwijderd')))), back()); }
const familySettings = run(async () => { const o = await api('storage'), mb = n => Math.round(n / 1e6) + ' MB', bar = el('div', 'bar2', el('i')); bar.firstChild.style.width = Math.min(100, o.used / o.max * 100) + '%';
  const again = run(async (d, t) => { await api('family', d); S = await api('state'); render(); toast(t); familySettings(); });
  sheet('Familie-instellingen', field('Naam van de groepschat', S.group_name, 30, v => api('family', { group: v }), 'Naam gewijzigd'), el('h3', '', 'Uitnodigen'), el('p', '', S.open ? `Familiecode: ${S.code}` : 'Er kunnen nu geen nieuwe mensen bij.'),
    el('div', 'acts', S.open ? btn('small', 'Link delen', invite) : null, S.open ? btn('small', 'Nieuwe code maken', () => confirm('Een nieuwe code maken? Oude uitnodigingslinks werken dan niet meer. Wie al meedoet, blijft gewoon.') && again({ newcode: true }, 'Nieuwe code gemaakt')) : null, btn('small', S.open ? 'Aanmelden sluiten' : 'Aanmelden openen', () => again({ open: !S.open }, S.open ? 'Aanmelden is gesloten' : 'Aanmelden is open'))),
    el('h3', '', 'Spookie World'), el('div', 'acts', btn('small warn', 'Alle gebouwde blokken weghalen', run(async () => { if (!confirm('Alles wat de familie gebouwd heeft weghalen? Dit kan niet terug.')) return; await api('clearworld'); toast('De wereld is weer leeg'); }))), el('h3', '', 'Opslag'), el('p', '', `${mb(o.used)} van ${mb(o.max)} gebruikt, ${o.spots} op Spotlight`), bar, el('p', 'fine', 'Verhalen en berichten op Spotlight verwijder je met het prullenbakje. Een bericht in de familiechat verwijder je door erop te tikken.'), back()); });
function leave() { const f = el('form'), l = el('label', '', 'Je wachtwoord'), i = el('input'); i.type = 'password'; i.id = l.htmlFor = 'lp'; i.autocomplete = 'current-password'; f.append(l, i, el('button', 'cta', 'Definitief verwijderen')); f.onsubmit = run(async e => { e.preventDefault(); await api('leave', { password: i.value }); S = null; location.reload(); }); sheet('Account verwijderen', el('p', '', "Al je foto's, verhalen en berichten verdwijnen. Dit kan niet ongedaan worden gemaakt."), f, back()); }
function passwd() { const f = el('form'), a = el('input'), b = el('input'); for (const [i, t, c, id] of [[a, 'Huidig wachtwoord', 'current-password', 'p1'], [b, 'Nieuw wachtwoord', 'new-password', 'p2']]) { i.type = 'password'; i.autocomplete = c; i.id = id; const l = el('label', '', t); l.htmlFor = id; f.append(l, i); } f.append(el('button', 'cta', 'Opslaan')); f.onsubmit = run(async e => { e.preventDefault(); await api('password', { old: a.value, next: b.value }); $('sheet').close(); toast('Wachtwoord gewijzigd'); }); sheet('Wachtwoord wijzigen', f, back()); }

boot();
