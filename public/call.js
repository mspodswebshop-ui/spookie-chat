// Bellen met één of meer mensen. Iedereen is rechtstreeks met iedereen verbonden (WebRTC, versleuteld); de server regelt alleen het overgaan.
const $ = i => document.getElementById(i);
export function setupCalls({ api, who, chatInfo, toast, ice, changed }) {
  let C = null, ac, ringT, clock, lock, chain = Promise.resolve();
  const send = (kind, data, to) => { const id = C?.id; if (!id) return chain; return chain = chain.then(() => api('signal', { call: id, kind, data, to })).catch(() => {}); };
  const status = t => { $('callStatus').textContent = t; };
  function tone(incoming) {
    stopTone(); const beep = () => { if (incoming && navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.([400, 200, 400]); try { ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); if (ac.state !== 'running' && incoming) return;
      for (const [f, w, d] of incoming ? [[659, 0, .18], [784, .2, .18], [988, .4, .35], [784, .9, .18], [988, 1.1, .4]] : [[425, 0, 1]]) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + w; o.frequency.value = f; o.type = incoming ? 'triangle' : 'sine'; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(incoming ? .25 : .06, t + .02); g.gain.setValueAtTime(incoming ? .25 : .06, t + d - .04); g.gain.linearRampToValueAtTime(0, t + d); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d); } } catch {} };
    beep(); ringT = setInterval(beep, incoming ? 2500 : 4000);
  }
  const stopTone = () => { clearInterval(ringT); if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(0); };
  function screen(mode) {
    const p = C.group ? chatInfo(C.chat) : who(C.chat); $('call').hidden = false; $('call').dataset.mode = mode; $('call').classList.toggle('vid', C.video); $('call').classList.toggle('grp', C.group); $('callAv').textContent = p.emoji; $('callName').textContent = p.name;
    $('cAccept').hidden = mode !== 'in'; $('cMic').hidden = mode === 'in'; for (const b of ['cCam', 'cFlip']) $(b).hidden = mode === 'in' || !C.video; $('cEnd').setAttribute('aria-label', mode === 'in' ? 'Weigeren' : 'Ophangen'); changed();
  }
  const VID = f => { const n = C?.group ? 480 : 960; return { facingMode: f, width: { ideal: n }, height: { ideal: Math.round(n * .5625) }, frameRate: { max: C?.group ? 20 : 30 } }; };
  async function getMedia(c) {
    if (c.stream) return true; if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error('Bellen kan niet in deze browser.');
    const audio = { echoCancellation: true, noiseSuppression: true }; let s;
    try { s = await navigator.mediaDevices.getUserMedia({ audio, video: c.video && VID('user') }); }
    catch { try { s = await navigator.mediaDevices.getUserMedia({ audio }); if (c.video) toast('Geen camera, de anderen horen je wel.'); } catch { throw new Error('Geef Spookie toestemming voor de microfoon om te bellen.'); } }
    if (C !== c) { s.getTracks().forEach(t => t.stop()); return false; }
    c.stream = s; $('localV').srcObject = s; $('localV').hidden = !s.getVideoTracks().length; return true;
  }
  const grid = () => { const n = C ? C.peers.size : 0; $('tiles').dataset.n = n > 6 ? 8 : n > 4 ? 6 : n > 2 ? 4 : n; };
  function peer(c, id, caller) {
    drop(c, id); const pc = new RTCPeerConnection({ iceServers: ice() }), p = { pc, caller, wait: [] }, u = who(id); c.peers.set(id, p);
    p.v = Object.assign(document.createElement('video'), { autoplay: true, playsInline: true }); p.el = document.createElement('div'); p.el.className = 'tile'; p.el.dataset.u = id; const a = document.createElement('span'), n = document.createElement('b'); a.className = 'av'; a.textContent = u.emoji; n.textContent = u.name; p.el.append(p.v, a, n); $('tiles').append(p.el); grid();
    c.stream.getTracks().forEach(t => pc.addTrack(t, c.stream)); if (c.video && !c.stream.getVideoTracks().length) pc.addTransceiver('video', { direction: 'recvonly' });
    pc.onicecandidate = e => { if (e.candidate && C === c) send('ice', e.candidate.toJSON(), id); };
    pc.ontrack = e => { if (p.v.srcObject !== e.streams[0]) p.v.srcObject = e.streams[0]; if (e.track.kind === 'video') p.el.classList.add('hasv'); p.v.play().catch(() => {}); };
    pc.onconnectionstatechange = () => { if (C !== c || c.peers.get(id) !== p) return; const s = pc.connectionState;
      if (s === 'connected') { clearTimeout(p.dead); p.dead = null; p.ok = true; p.el.classList.remove('lost'); if (!c.t0) { c.t0 = Date.now(); $('call').dataset.mode = 'live'; } tick(); }
      else if (s === 'disconnected' || s === 'failed') { p.el.classList.add('lost'); if (!c.group) status('Opnieuw verbinden…'); if (p.caller) offer(c, id, true); p.dead ??= setTimeout(() => fail(c, id, 'De verbinding is verbroken.'), 20000); } };
    p.dead = setTimeout(() => { if (!p.ok) fail(c, id, c.group ? `Verbinden met ${u.name} lukt niet.` : 'Verbinden lukt niet op dit netwerk. Probeer het via wifi.'); }, 25000); return p;
  }
  function fail(c, id, text) { if (C !== c) return; toast(text); drop(c, id); if (!c.peers.size) end(true); }
  function drop(c, id) { const p = c.peers.get(id); if (!p) return; clearTimeout(p.dead); c.peers.delete(id); p.pc.close(); p.v.srcObject = null; p.el.remove(); if (C === c) grid(); }
  async function offer(c, id, restart) { const p = c.peers.get(id); try { if (!p || p.pc.signalingState !== 'stable') return; await p.pc.setLocalDescription(await p.pc.createOffer({ iceRestart: !!restart })); if (C === c) send('offer', { type: 'offer', sdp: p.pc.localDescription.sdp }, id); } catch (e) { console.error(e); } }
  const tick = () => { clearInterval(clock); const f = () => { if (!C?.t0) return; const s = (Date.now() - C.t0) / 1000 | 0; status(`${s / 60 | 0}:${String(s % 60).padStart(2, '0')}${C.group ? ` · ${C.peers.size + 1} mensen` : ''}`); }; f(); clock = setInterval(f, 1000); };
  const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && C?.peers.size) awake(); });
  function end(tell) {
    if (!C) return; const c = C; if (tell && c.id) send('end'); C = null; stopTone(); clearInterval(clock); for (const id of [...c.peers.keys()]) drop(c, id); c.stream?.getTracks().forEach(t => t.stop()); lock?.release?.().catch(() => {}); lock = null;
    $('localV').srcObject = null; $('localV').hidden = true; $('localV').classList.add('mir'); $('call').hidden = true; $('tiles').replaceChildren(); for (const b of ['cMic', 'cCam']) $(b).setAttribute('aria-pressed', false); changed();
  }
  const make = o => ({ peers: new Map(), group: o.chat <= 0, ...o });
  async function start(chat, video) {
    if (C) return; const c = C = make({ chat, video, caller: true }); screen('out'); status('Verbinden…');
    try { if (!await getMedia(c)) return; const r = await api('ring', { to: chat, video }); if (C !== c) { api('signal', { call: r.call, kind: 'end' }).catch(() => {}); return; } c.id = r.call; if (r.join) return accept(); status('Gaat over…'); tone(false); awake(); }
    catch (e) { if (C === c) end(); toast(e.message); }
  }
  async function join(m) { if (C) return; C = make({ id: m.call, chat: m.chat, video: m.video }); await accept(); }
  async function accept() {
    const c = C; if (!c || c.busy) return; c.busy = true; stopTone(); screen('out'); status('Verbinden…');
    try { if (!await getMedia(c)) return; const { peers } = await api('signal', { call: c.id, kind: 'accept' }); if (C !== c) return; awake(); for (const id of peers) { peer(c, id, true); await offer(c, id); } } catch (e) { if (C === c) { C.id = null; end(); } toast(e.message); }
  }
  async function on(m) {
    if (m.kind === 'ring') { if (C) return; const chat = m.chat <= 0 ? m.chat : m.from; C = make({ id: m.call, chat, video: m.video }); screen('in'); status(C.group ? `${who(m.from).name} belt de groep` : m.video ? 'wil videobellen' : 'belt je'); tone(true); return; }
    const c = C; if (!c || c.id !== m.call) return; let p = c.peers.get(m.user);
    try {
      if (m.kind === 'end') { const n = c.group ? 'Niemand' : who(c.chat).name, t = c.caller && !c.t0 && (m.why === 'decline' || m.why === 'missed') ? `${n} neemt op dit moment niet op.` : m.why === 'lost' ? 'De verbinding is verbroken.' : ''; end(); if (t) toast(t.replace('Niemand neemt op dit moment niet op', 'Er neemt nu niemand op')); }
      else if (m.kind === 'taken') { if (!c.caller && !c.busy) end(); }
      else if (!c.stream) return;
      else if (m.kind === 'joined') { stopTone(); if (!c.t0) status('Verbinden…'); peer(c, m.user, false); if (c.stream.getVideoTracks()[0]?.enabled === false) send('cam', { on: false }); }
      else if (m.kind === 'left') { drop(c, m.user); if (c.group) toast(who(m.user).name + ' heeft opgehangen.'); }
      else if (m.kind === 'offer') { if (!p) p = peer(c, m.user, false); await p.pc.setRemoteDescription(m.data); await flush(p); await p.pc.setLocalDescription(await p.pc.createAnswer()); send('answer', { type: 'answer', sdp: p.pc.localDescription.sdp }, m.user); }
      else if (!p) return;
      else if (m.kind === 'answer') { await p.pc.setRemoteDescription(m.data); await flush(p); }
      else if (m.kind === 'ice') { if (p.pc.remoteDescription) await p.pc.addIceCandidate(m.data).catch(() => {}); else p.wait.push(m.data); }
      else if (m.kind === 'cam') p.el.classList.toggle('nocam', !m.data?.on);
    } catch (e) { console.error(e); }
  }
  const flush = async p => { for (const i of p.wait.splice(0)) await p.pc.addIceCandidate(i).catch(() => {}); };
  // Berichten na elkaar verwerken, anders kan een kandidaat het aanbod inhalen.
  let line = Promise.resolve(); const receive = m => { line = line.then(() => on(m)); };
  $('cEnd').onclick = () => end(true); $('cAccept').onclick = accept;
  $('cMic').onclick = () => { const t = C?.stream?.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; $('cMic').setAttribute('aria-pressed', !t.enabled); };
  $('cCam').onclick = () => { const t = C?.stream?.getVideoTracks()[0]; if (!t) return; t.enabled = !t.enabled; $('cCam').setAttribute('aria-pressed', !t.enabled); $('localV').hidden = !t.enabled; send('cam', { on: t.enabled }); };
  $('cFlip').onclick = async () => { const c = C, old = c?.stream?.getVideoTracks()[0]; if (!old || c.flipping) return; c.flipping = true; const next = c.back ? 'user' : 'environment'; old.stop(); const get = f => navigator.mediaDevices.getUserMedia({ video: VID(f) });
    try { let s; try { s = await get(next); c.back = next !== 'user'; } catch { s = await get(c.back ? 'environment' : 'user'); } const t = s.getVideoTracks()[0]; if (C !== c) return t.stop(); t.enabled = old.enabled; c.stream.removeTrack(old); c.stream.addTrack(t); for (const p of c.peers.values()) await p.pc.getSenders().find(x => x.track === old)?.replaceTrack(t); $('localV').srcObject = c.stream; $('localV').classList.toggle('mir', !c.back); } catch { toast('Camera draaien lukt niet.'); } finally { c.flipping = false; } };
  return { start, join, receive, get active() { return !!C; } };
}
