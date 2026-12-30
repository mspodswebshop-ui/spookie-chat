// Spookie World: samen rondlopen, parkour, munten, bouwen en tikkertje.
import * as T from '/vendor/three.mjs';
import { BOXES, COINS, SPAWN, PHYS as P, PALET, BUILD, offset, solid } from '/level.js';
const el = (tag, cls, txt) => { const e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; };
const COL = ['#ff8a65', '#4fc3f7', '#b388ff', '#43d17d', '#f06292', '#ffc93c', '#5c8dff', '#ff6b5e'];
const clock = ms => `${ms / 60000 | 0}:${String((ms / 1000 | 0) % 60).padStart(2, '0')}`;

export function openWorld({ root, send, me, who, toast }) {
  const ren = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }), cv = ren.domElement; ren.setPixelRatio(Math.min(devicePixelRatio, 1.5)); cv.className = 'w3d';
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(65, 1, .1, 260); scene.background = new T.Color('#8fd3f4'); scene.fog = new T.Fog('#8fd3f4', 70, 190);
  scene.add(new T.HemisphereLight('#ffffff', '#7a9a78', 2.1)); const sun = new T.DirectionalLight('#fff2d8', 2); sun.position.set(30, 60, 25); scene.add(sun);
  const cube = new T.BoxGeometry(1, 1, 1), M = new T.Matrix4(), Q = new T.Quaternion(), col = new T.Color();
  const still = BOXES.filter(b => b.k !== 'move' && b.k !== 'blink'), stat = new T.InstancedMesh(cube, new T.MeshLambertMaterial(), still.length);
  still.forEach((b, i) => { stat.setMatrixAt(i, M.compose(new T.Vector3(...b.p), Q, new T.Vector3(...b.s))); stat.setColorAt(i, col.set(b.c)); }); scene.add(stat);
  const dyn = BOXES.filter(b => b.k === 'move' || b.k === 'blink').map(b => { const m = new T.Mesh(cube, new T.MeshLambertMaterial({ color: b.c, transparent: b.k === 'blink' })); m.scale.set(...b.s); m.position.set(...b.p); scene.add(m); return { b, m }; });
  const sea = new T.Mesh(new T.PlaneGeometry(600, 600), new T.MeshLambertMaterial({ color: '#2f8fc4' })); sea.rotation.x = -Math.PI / 2; sea.position.y = -7; scene.add(sea);
  const wolk = new T.InstancedMesh(cube, new T.MeshBasicMaterial({ color: '#ffffff', fog: false, transparent: true, opacity: .85 }), 24); for (let i = 0; i < 24; i++) { const a = i * 2.4; wolk.setMatrixAt(i, M.compose(new T.Vector3(Math.cos(a) * (60 + i * 3), 42 + i % 5 * 4, Math.sin(a) * (60 + i * 3)), Q, new T.Vector3(12 + i % 4 * 3, 2.5, 6 + i % 3 * 2))); } scene.add(wolk);
  const coinGeo = new T.CylinderGeometry(.42, .42, .12, 18).rotateX(Math.PI / 2), coins = COINS.map(c => { const m = new T.Mesh(coinGeo, new T.MeshLambertMaterial({ color: '#ffd23f', emissive: '#8a5a00' })); m.position.set(...c); scene.add(m); return m; });
  // zelfgebouwde blokken
  const blocks = new Map(), bm = new T.InstancedMesh(cube, new T.MeshLambertMaterial(), BUILD.cap); bm.count = 0; bm.frustumCulled = false; bm.setColorAt(0, col.set('#fff')); scene.add(bm); let order = [];
  const rebuild = () => { order = [...blocks.values()]; bm.count = order.length; order.forEach((b, i) => { bm.setMatrixAt(i, M.makeTranslation(b.x, b.y + .5, b.z)); bm.setColorAt(i, col.set(PALET[b.c])); }); bm.instanceMatrix.needsUpdate = true; bm.instanceColor.needsUpdate = true; bm.computeBoundingSphere(); };
  const put = (x, y, z, c) => blocks.set(`${x},${y},${z}`, { x, y, z, c, lo: [x - .5, y, z - .5], hi: [x + .5, y + 1, z + .5], k: 'solid' });

  // ---------- poppetjes ----------
  function label(draw, w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t; }
  function avatar(id) {
    const u = who(id), g = new T.Group(), c = COL[id % COL.length], mat = k => new T.MeshLambertMaterial({ color: k }), part = (w, h, d, x, y, z, m, p = g) => { const o = new T.Mesh(cube, m); o.scale.set(w, h, d); o.position.set(x, y, z); p.add(o); return o; };
    const limb = (x, y, w, m) => { const j = new T.Group(); j.position.set(x, y, 0); part(w, .7, .3, 0, -.35, 0, m, j); g.add(j); return j; };
    const skin = mat('#ffe0bd'), shirt = mat(c), pants = mat('#2f3e63'); part(.72, .68, .38, 0, 1.02, 0, shirt); const L = [limb(-.2, .7, .3, pants), limb(.2, .7, .3, pants), limb(-.5, 1.33, .25, shirt), limb(.5, 1.33, .25, shirt)];
    const face = new T.MeshLambertMaterial({ map: label(x => { x.fillStyle = '#ffe0bd'; x.fillRect(0, 0, 128, 128); x.font = '100px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(u.emoji, 64, 70); }, 128, 128) }); if (u.photo) { const i = new Image(); i.onload = () => { const m = face.map; m.image.getContext('2d').drawImage(i, 0, 0, 128, 128); m.needsUpdate = true; }; i.src = '/media/' + u.photo; } const head = new T.Mesh(cube, [skin, skin, skin, skin, face, skin]); head.scale.setScalar(.6); head.position.y = 1.67; g.add(head);
    const tag = new T.Sprite(new T.SpriteMaterial({ map: label(x => { x.font = '800 38px system-ui'; const w = Math.min(248, x.measureText(u.name).width + 30); x.fillStyle = '#10231fc0'; x.beginPath(); x.roundRect(128 - w / 2, 6, w, 52, 26); x.fill(); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(u.name, 128, 33, 230); }, 256, 64), depthTest: false })); tag.scale.set(2.2, .55, 1); tag.position.y = 2.45; g.add(tag);
    const it = part(.36, .36, .36, 0, 3.05, 0, new T.MeshBasicMaterial({ color: '#ff2f2f' })); it.rotation.set(.8, .6, 0); it.visible = false;
    const sh = new T.Mesh(new T.CircleGeometry(.45, 16).rotateX(-Math.PI / 2), new T.MeshBasicMaterial({ color: '#000', transparent: true, opacity: .22 })); sh.position.y = .03; g.add(sh); scene.add(g); return { g, L, it, sh, walk: 0, t: null };
  }
  const kill = a => { scene.remove(a.g); a.g.traverse(o => { if (o.isMesh || o.isSprite) for (const m of [o.material].flat()) { m.map?.dispose(); m.dispose(); } }); };
  const swing = (a, sp, air, dt) => { a.walk += sp * dt * 2.2; const s = air ? .9 : Math.sin(a.walk) * Math.min(1, sp / 4) * .9; a.L[0].rotation.x = s; a.L[1].rotation.x = -s; a.L[2].rotation.x = air ? -2.6 : -s; a.L[3].rotation.x = air ? -2.6 : s; };
  const mine = avatar(me), O = new Map();

  // ---------- natuurkunde ----------
  const pos = [SPAWN[0] + Math.random() * 4 - 2, SPAWN[1], SPAWN[2] + Math.random() * 3 - 1.5], vel = [0, 0, 0]; let ry = Math.PI, yaw = 0, pitch = .35, dist = 7.5, ground = null, off = 0, home = [...SPAWN], t0 = 0, cp = 0, dead = false;
  const now = () => (Date.now() + off) / 1000, A = BOXES.map(b => ({ b, k: b.k, lo: b.p.map((v, i) => v - b.s[i] / 2), hi: b.p.map((v, i) => v + b.s[i] / 2), base: [b.p[0], b.p[2]] }));
  const D = A.filter(a => a.k === 'move' || a.k === 'blink'); const place = t => { for (const a of D) { if (a.k === 'move') { const [dx, dz] = offset(a.b, t); a.d = [a.base[0] + dx - (a.lo[0] + a.b.s[0] / 2), a.base[1] + dz - (a.lo[2] + a.b.s[2] / 2)]; a.lo[0] += a.d[0]; a.hi[0] += a.d[0]; a.lo[2] += a.d[1]; a.hi[2] += a.d[1]; } else a.off = !solid(a.b, t); } };
  const r = P.w / 2; function* near() { for (const a of A) if (!a.off && a.hi[0] > pos[0] - 2 && a.lo[0] < pos[0] + 2 && a.hi[2] > pos[2] - 2 && a.lo[2] < pos[2] + 2) yield a; for (const b of blocks.values()) if (Math.abs(b.x - pos[0]) < 2 && Math.abs(b.z - pos[2]) < 2 && Math.abs(b.y - pos[1]) < 4) yield b; }
  const over = a => pos[0] + r > a.lo[0] && pos[0] - r < a.hi[0] && pos[1] + P.h > a.lo[1] && pos[1] < a.hi[1] && pos[2] + r > a.lo[2] && pos[2] - r < a.hi[2];
  function respawn(why) { pos.splice(0, 3, ...home); vel.fill(0); ground = null; if (why) flash(why); }
  function step(dt) {
    place(now()); if (ground?.k === 'move') { pos[0] += ground.d[0]; pos[2] += ground.d[1]; }
    let ix = joy[0] + (key.d ? 1 : 0) - (key.a ? 1 : 0), iz = joy[1] + (key.s ? 1 : 0) - (key.w ? 1 : 0); const n = Math.hypot(ix, iz); if (n > 1) { ix /= n; iz /= n; }
    const c = Math.cos(yaw), s = Math.sin(yaw), wx = (ix * c + iz * s) * P.speed, wz = (iz * c - ix * s) * P.speed, k = Math.min(1, dt * (ground ? 14 : 7)); vel[0] += (wx - vel[0]) * k; vel[2] += (wz - vel[2]) * k;
    if (n > .1) { let d = Math.atan2(wx, wz) - ry; d = Math.atan2(Math.sin(d), Math.cos(d)); ry += d * Math.min(1, dt * 12); }
    if ((jump || key.j) && ground) { vel[1] = P.jump; ground = null; beep(420, .07); } vel[1] = Math.max(-40, vel[1] - P.g * dt);
    const N = [...near()];
    for (const i of [0, 2]) { pos[i] += vel[i] * dt; for (const a of N) if (over(a)) { if (a.k === 'lava') { hurt = true; continue; } const up = a.hi[1] - pos[1]; if (up <= .42 && vel[1] <= 0) { const y = pos[1]; pos[1] = a.hi[1]; if (!N.some(b => b !== a && over(b))) continue; pos[1] = y; } const mid = (a.lo[i] + a.hi[i]) / 2; pos[i] = pos[i] < mid ? a.lo[i] - r - 1e-3 : a.hi[i] + r + 1e-3; vel[i] = 0; } }
    pos[1] += vel[1] * dt; const was = ground; ground = null; for (const a of N) if (over(a)) { if (a.k === 'lava') { hurt = true; continue; } if (vel[1] <= 0) { pos[1] = a.hi[1]; ground = a; vel[1] = 0; } else { pos[1] = a.lo[1] - P.h - 1e-3; vel[1] = 0; } }
    if (ground && ground !== was) land(ground.b || ground); if (hurt) { hurt = false; respawn('Au, lava! 🔥'); } if (pos[1] < -6) respawn(t0 ? 'Gevallen! Terug naar het laatste punt' : 'Plons! 💦');
    COINS.forEach((q, i) => { if (coins[i].visible && Math.hypot(pos[0] - q[0], pos[1] + .9 - q[1], pos[2] - q[2]) < 1.3) { coins[i].visible = false; send({ t: 'w', k: 'p', p: [...pos, ry] }); send({ t: 'w', k: 'coin', i }); beep(990, .06); beep(1320, .12, .06); } });
  }
  let hurt = false; function land(b) {
    if (b.k === 'pad') { vel[1] = P.bounce; ground = null; beep(260, .18); }
    else if (b.k === 'start' && !t0) { t0 = Date.now(); cp = 0; home = [b.p[0], b.p[1] + .4, b.p[2]]; send({ t: 'w', k: 'start' }); flash('Parkour! Klim naar de top 👑'); }
    else if (b.k === 'check' && t0 && b.n > cp) { cp = b.n; home = [b.p[0], b.p[1] + .4, b.p[2]]; flash('Tussenpunt! 🚩'); beep(660, .1); beep(880, .15, .1); }
    else if (b.k === 'finish' && t0) { send({ t: 'w', k: 'p', p: [...pos, ry] }); send({ t: 'w', k: 'finish' }); t0 = 0; home = [...SPAWN]; }
    else if (b.k === 'grass' && t0) { t0 = 0; home = [...SPAWN]; }
  }

  // ---------- bediening ----------
  const hud = el('div', 'whud'), top = el('p', 'wtop'), msg = el('p', 'wmsg'), stick = el('div', 'wstick'), knob = el('i'), jb = el('button', 'wjump', '⤒'), side = el('div', 'wside'), pal = el('div', 'wpal'); stick.append(knob); jb.setAttribute('aria-label', 'Springen'); pal.hidden = true; msg.setAttribute('role', 'status');
  const joy = [0, 0], key = {}; let jump = false, mode = null, colr = 0, n = 0, tag = null, ft, ac;
  const beep = (f, d, w = 0) => { try { ac ??= new (window.AudioContext || window.webkitAudioContext)(); const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + w; o.frequency.value = f; g.gain.setValueAtTime(.09, t); g.gain.exponentialRampToValueAtTime(.001, t + d); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d); } catch {} };
  const flash = t => { msg.textContent = t; clearTimeout(ft); ft = setTimeout(() => { msg.textContent = ''; }, 2600); };
  stick.onpointerdown = e => { stick.setPointerCapture(e.pointerId); stick.on = true; stick.onpointermove(e); }; stick.onpointermove = e => { if (!stick.on) return; const b = stick.getBoundingClientRect(); let x = (e.clientX - b.left - b.width / 2) / (b.width / 2), y = (e.clientY - b.top - b.height / 2) / (b.height / 2); const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } joy[0] = Math.abs(x) < .12 ? 0 : x; joy[1] = Math.abs(y) < .12 ? 0 : y; knob.style.transform = `translate(${x * 34}px,${y * 34}px)`; }; stick.onpointerup = stick.onpointercancel = () => { stick.on = false; joy[0] = joy[1] = 0; knob.style.transform = ''; };
  jb.onpointerdown = e => { jb.setPointerCapture(e.pointerId); jump = true; }; jb.onpointerup = jb.onpointercancel = () => { jump = false; };
  const sb = (t, l, f) => { const b = el('button', 'round', t); b.setAttribute('aria-label', l); b.onclick = () => f(b); side.append(b); return b; };
  const setMode = m => { mode = m; bb.setAttribute('aria-pressed', m === 'put'); hb.setAttribute('aria-pressed', m === 'del'); pal.hidden = m !== 'put'; if (m) flash(m === 'put' ? 'Tik waar je een blok wilt' : 'Tik op een gebouwd blok om het weg te halen'); };
  const bb = sb('🧱', 'Bouwen', () => setMode(mode === 'put' ? null : 'put')), hb = sb('🔨', 'Blok weghalen', () => setMode(mode === 'del' ? null : 'del')); sb('🏃', 'Tikkertje starten', () => send({ t: 'w', k: 'tag' })); const ems = el('div', 'wems'); ems.hidden = true; sb('😀', 'Reageren', () => { ems.hidden = !ems.hidden; }); for (const e of ['👋', '😂', '❤️', '👍', '😱', '💃']) { const b = el('button', 'round', e); b.onclick = () => { send({ t: 'w', k: 'emo', e }); ems.hidden = true; }; ems.append(b); } sb('🏠', 'Terug naar het begin', () => { t0 = 0; home = [...SPAWN]; respawn(); });
  PALET.forEach((c, i) => { const b = el('button'); b.style.background = c; b.setAttribute('aria-label', 'Kleur ' + (i + 1)); b.setAttribute('aria-pressed', i === 0); b.onclick = () => { colr = i; [...pal.children].forEach((x, j) => x.setAttribute('aria-pressed', i === j)); }; pal.append(b); });
  hud.append(top, msg, stick, jb, side, ems, pal); root.append(cv, hud);
  const ray = new T.Raycaster(); let drag = null; cv.onpointerdown = e => { cv.setPointerCapture(e.pointerId); if (!drag) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, m: 0 }; };
  cv.onpointermove = e => { if (drag?.id !== e.pointerId) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.m += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY; yaw -= dx * .0065; pitch = Math.min(1.35, Math.max(-.35, pitch + dy * .005)); };
  cv.onpointercancel = () => { drag = null; }; cv.onpointerup = e => { if (drag?.id !== e.pointerId) return; const tap = drag.m < 9; drag = null; if (!tap || !mode) return; const b = cv.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam); const h = ray.intersectObjects(bm.count ? [bm, stat] : [stat])[0]; if (!h) return;
    if (mode === 'del') { if (h.object !== bm) return flash('Alleen gebouwde blokken kunnen weg'); const q = order[h.instanceId]; return send({ t: 'w', k: 'del', x: q.x, y: q.y, z: q.z }); }
    const p = h.point.addScaledVector(h.face.normal, .5), x = Math.round(p.x), y = Math.max(0, Math.floor(p.y + .01)), z = Math.round(p.z); if (Math.hypot(pos[0] - x, pos[1] - y, pos[2] - z) > 15) return flash('Te ver weg, loop dichterbij'); if (Math.abs(x) > BUILD.max || Math.abs(z) > BUILD.max || y > BUILD.top) return flash('Hier kun je niet bouwen'); if (pos[0] + r > x - .5 && pos[0] - r < x + .5 && pos[2] + r > z - .5 && pos[2] - r < z + .5 && pos[1] < y + 1 && pos[1] + P.h > y) return flash('Daar sta je zelf'); send({ t: 'w', k: 'put', x, y, z, c: colr }); };
  const K = { w: 'w', arrowup: 'w', s: 's', arrowdown: 's', a: 'a', arrowleft: 'a', d: 'd', arrowright: 'd', ' ': 'j' }, kd = e => { const k = K[e.key.toLowerCase()]; if (k) { key[k] = e.type === 'keydown'; e.preventDefault(); } }; addEventListener('keydown', kd); addEventListener('keyup', kd); const blur = () => { for (const k in key) key[k] = false; }; addEventListener('blur', blur);

  // ---------- netwerk ----------
  const bubble = (id, e) => { const a = id === me ? mine : O.get(id); if (!a) return; const s = new T.Sprite(new T.SpriteMaterial({ map: label(x => { x.font = '96px system-ui'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(e, 64, 70); }, 128, 128), depthTest: false })); s.position.y = 3.2; a.g.add(s); setTimeout(() => { a.g.remove(s); s.material.map.dispose(); s.material.dispose(); }, 2500); };
  const names = l => l.map(i => i === me ? 'jij' : who(i).name).join(' en ');
  function setTag(m) { tag = m && { it: m.it, end: Date.now() + m.left }; mine.it.visible = tag?.it === me; for (const [i, a] of O) a.it.visible = tag?.it === i; if (tag) { flash(tag.it === me ? 'Jij bent de tikker! Ren achter iemand aan 🏃' : `${who(tag.it).name} is de tikker, ren weg!`); beep(tag.it === me ? 220 : 520, .2); } }
  function receive(m) {
    if (m.k === 'hello') { off = m.now - Date.now(); blocks.clear(); m.blocks.forEach(b => put(...b)); rebuild(); coins.forEach((c, i) => { c.visible = !m.gone.includes(i); }); for (const id of [...O.keys()]) if (!(id in m.P)) { kill(O.get(id)); O.delete(id); } others(m.P); if (m.tag) setTag(m.tag); send({ t: 'w', k: 'p', p: [...pos, ry] }); }
    else if (m.k === 'pos') others(m.P); else if (m.k === 'out') { const a = O.get(m.id); if (a) { kill(a); O.delete(m.id); flash(who(m.id).name + ' is weg'); } }
    else if (m.k === 'put') { put(m.x, m.y, m.z, m.c); rebuild(); } else if (m.k === 'del') { blocks.delete(`${m.x},${m.y},${m.z}`); rebuild(); } else if (m.k === 'clear') { blocks.clear(); rebuild(); }
    else if (m.k === 'coin') { coins[m.i].visible = false; if (m.id === me) n = m.n; } else if (m.k === 'coinback') coins[m.i].visible = true; else if (m.k === 'emo') bubble(m.id, m.e); else if (m.k === 'msg') flash(m.text);
    else if (m.k === 'tag') setTag(m); else if (m.k === 'tagend') { setTag(null); flash(m.win.length ? `Tikkertje klaar! ${m.win.includes(me) ? '🏆 ' : ''}Gewonnen: ${names(m.win)}` : 'Tikkertje is klaar'); }
    else if (m.k === 'finish') { flash(`👑 ${m.id === me ? 'Jij haalde' : who(m.id).name + ' haalde'} de top in ${clock(m.ms)}!`); bubble(m.id, '👑'); if (m.id === me) [523, 659, 784, 1047].forEach((f, i) => beep(f, .2, i * .13)); }
  }
  function others(L) { for (const [k, p] of Object.entries(L)) { const id = +k; if (id === me) continue; let a = O.get(id); if (!a) { O.set(id, a = avatar(id)); a.g.position.set(p[0], p[1], p[2]); a.it.visible = tag?.it === id; flash(who(id).name + ' is er ook!'); } a.t = p; } }

  // ---------- beeld ----------
  let on = true, last = performance.now(), acc = 0, sent = 0, lp = '', w = 0, h = 0; const eye = new T.Vector3(), look = new T.Vector3();
  const inside = (x, y, z) => { for (const a of A) if (!a.off && x > a.lo[0] - .1 && x < a.hi[0] + .1 && y > a.lo[1] - .1 && y < a.hi[1] + .1 && z > a.lo[2] - .1 && z < a.hi[2] + .1) return true; return false; };
  function frame(t) {
    if (!on) return; requestAnimationFrame(frame); if (root.clientWidth !== w || root.clientHeight !== h) { w = root.clientWidth; h = root.clientHeight; if (!w || !h) return; ren.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? 72 : 60; cam.updateProjectionMatrix(); }
    const dt = Math.min(.1, (t - last) / 1000); last = t; acc += dt; while (acc > 1 / 60) { step(1 / 60); acc -= 1 / 60; }
    const T0 = now(); for (const { b, m } of dyn) { if (b.k === 'move') { const [dx, dz] = offset(b, T0); m.position.set(b.p[0] + dx, b.p[1], b.p[2] + dz); } else { const q = ((T0 + b.ph) % b.per + b.per) % b.per; m.visible = q < b.on; m.material.opacity = b.on - q < .9 ? .45 + .35 * Math.sin(q * 22) : 1; } }
    coins.forEach((c, i) => { c.rotation.y = T0 * 2.5 + i; c.position.y = COINS[i][1] + Math.sin(T0 * 2 + i) * .12; });
    mine.g.position.set(...pos); mine.g.rotation.y = ry; swing(mine, Math.hypot(vel[0], vel[2]), !ground, dt); mine.sh.visible = !!ground; mine.it.rotation.y = T0 * 3;
    for (const a of O.values()) if (a.t) { const g = a.g.position, k = Math.min(1, dt * 11), px = g.x, pz = g.z, far = Math.hypot(a.t[0] - g.x, a.t[1] - g.y, a.t[2] - g.z) > 12; if (far) g.set(a.t[0], a.t[1], a.t[2]); else { g.x += (a.t[0] - g.x) * k; g.y += (a.t[1] - g.y) * k; g.z += (a.t[2] - g.z) * k; } let d = a.t[3] - a.g.rotation.y; a.g.rotation.y += Math.atan2(Math.sin(d), Math.cos(d)) * k; swing(a, far ? 0 : Math.hypot(g.x - px, g.z - pz) / Math.max(dt, .001), Math.abs(a.t[1] - g.y) > .25, dt); a.it.rotation.y = T0 * 3; }
    look.set(pos[0], pos[1] + 1.7, pos[2]); const cp1 = Math.cos(pitch), dir = [Math.sin(yaw) * cp1, Math.sin(pitch), Math.cos(yaw) * cp1]; let dd = 1; for (; dd < dist; dd += .5) if (inside(look.x + dir[0] * dd, look.y + dir[1] * dd, look.z + dir[2] * dd)) break; dd = Math.max(1.2, dd - .4); eye.set(look.x + dir[0] * dd, look.y + dir[1] * dd, look.z + dir[2] * dd); cam.position.lerp(eye, Math.min(1, dt * 18)); cam.lookAt(look); ren.render(scene, cam);
    if (t - sent > 100) { const p = [...pos, ry].map(v => Math.round(v * 100) / 100), s = p.join(); if (s !== lp) { send({ t: 'w', k: 'p', p }); lp = s; } sent = t; const L = [`🪙 ${n}`, `👥 ${O.size + 1}`]; if (t0) L.push(`⏱️ ${clock(Date.now() - t0)}`); if (tag) L.push(`🏃 ${tag.it === me ? 'Jij tikt!' : who(tag.it).name} ${clock(Math.max(0, tag.end - Date.now()))}`); const x = L.join('   '); if (top.textContent !== x) top.textContent = x; }
  }
  cam.position.set(pos[0], 6, pos[2] + 8); requestAnimationFrame(frame); send({ t: 'w', k: 'in' }); flash('Welkom! Loop met de stick, sleep om rond te kijken');
  return { receive, rejoin: () => send({ t: 'w', k: 'in' }), close() { on = false; send({ t: 'w', k: 'out' }); removeEventListener('keydown', kd); removeEventListener('keyup', kd); removeEventListener('blur', blur); clearTimeout(ft); ac?.close().catch(() => {}); for (const a of [mine, ...O.values()]) kill(a); scene.traverse(o => { o.geometry?.dispose?.(); }); ren.dispose(); ren.forceContextLoss(); hud.remove(); cv.remove(); },
    test: { pos, vel, O, blocks, coins, near: () => ground?.b?.k || ground?.k, warp: (x, y, z) => { pos.splice(0, 3, x, y, z); vel.fill(0); ground = null; }, look: (a, b) => { yaw = a; pitch = b; } } };
}
