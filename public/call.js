// Bellen: beeld en geluid gaan rechtstreeks van toestel naar toestel (WebRTC, versleuteld). De server regelt alleen het overgaan.
const $ = i => document.getElementById(i);
export function setupCalls({ api, who, toast, ice, changed }) {
  let C = null, ac, ringT, clock, lock, chain = Promise.resolve();
  const send = (kind, data) => { const id = C?.id; if (!id) return chain; return chain = chain.then(() => api('signal', { call: id, kind, data })).catch(() => {}); };
  const status = t => { $('callStatus').textContent = t; };
  function tone(incoming) {
    stopTone(); const beep = () => { if (incoming) navigator.vibrate?.([400, 200, 400]); try { ac ??= new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); if (ac.state !== 'running' && incoming) return;
      for (const [f, w, d] of incoming ? [[659, 0, .18], [784, .2, .18], [988, .4, .35], [784, .9, .18], [988, 1.1, .4]] : [[425, 0, 1]]) { const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime + w; o.frequency.value = f; o.type = incoming ? 'triangle' : 'sine'; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(incoming ? .25 : .06, t + .02); g.gain.setValueAtTime(incoming ? .25 : .06, t + d - .04); g.gain.linearRampToValueAtTime(0, t + d); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + d); } } catch {} };
    beep(); ringT = setInterval(beep, incoming ? 2500 : 4000);
  }
  const stopTone = () => { clearInterval(ringT); navigator.vibrate?.(0); };
  function screen(mode) {
    const p = who(C.with); $('call').hidden = false; $('call').dataset.mode = mode; $('call').classList.toggle('vid', C.video); $('callAv').textContent = p.emoji; $('callName').textContent = p.name;
    $('cAccept').hidden = mode !== 'in'; for (const b of ['cMic']) $(b).hidden = mode === 'in'; for (const b of ['cCam', 'cFlip']) $(b).hidden = mode === 'in' || !C.video;
    $('cEnd').setAttribute('aria-label', mode === 'in' ? 'Weigeren' : 'Ophangen'); changed();
  }
  async function getMedia(c) {
    if (!navigator.mediaDevices?.getUserMedia || !window.RTCPeerConnection) throw new Error('Bellen kan niet in deze browser.');
    const audio = { echoCancellation: true, noiseSuppression: true }, video = { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 540 } };
    let s; try { s = await navigator.mediaDevices.getUserMedia({ audio, video: c.video && video }); }
    catch { try { s = await navigator.mediaDevices.getUserMedia({ audio }); if (c.video) toast('Geen camera, de ander hoort je wel.'); } catch { throw new Error('Geef Spookie toestemming voor de microfoon om te bellen.'); } }
    if (C !== c) { s.getTracks().forEach(t => t.stop()); return false; }
    c.stream = s; $('localV').srcObject = s; $('localV').hidden = !s.getVideoTracks().length; return true;
  }
  function peer(c) {
    const pc = c.pc = new RTCPeerConnection({ iceServers: ice() }); c.wait = [];
    c.stream.getTracks().forEach(t => pc.addTrack(t, c.stream));
    if (c.video && !c.stream.getVideoTracks().length) pc.addTransceiver('video', { direction: 'recvonly' });
    pc.onicecandidate = e => { if (e.candidate && C === c) send('ice', e.candidate.toJSON()); };
    pc.ontrack = e => { const v = $('remoteV'); if (v.srcObject !== e.streams[0]) v.srcObject = e.streams[0]; v.play().catch(() => {}); };
    pc.onconnectionstatechange = () => { if (C !== c) return; const s = pc.connectionState;
      if (s === 'connected') { clearTimeout(c.dead); c.dead = null; if (!c.t0) { c.t0 = Date.now(); $('call').dataset.mode = 'live'; } tick(); }
      else if (s === 'disconnected' || s === 'failed') { status('Opnieuw verbinden…'); if (c.caller) offer(c, true); c.dead ??= setTimeout(() => { if (C === c) { end(true); toast('De verbinding is verbroken.'); } }, 20000); } };
    // Lukt verbinden helemaal niet, blijf dan niet eindeloos wachten.
    c.dead = setTimeout(() => { if (C === c && !c.t0) { end(true); toast('Verbinden lukt niet op dit netwerk. Probeer het via wifi.'); } }, 25000);
  }
  async function offer(c, restart) { try { if (c.pc.signalingState !== 'stable') return; await c.pc.setLocalDescription(await c.pc.createOffer({ iceRestart: !!restart })); if (C === c) send('offer', { type: 'offer', sdp: c.pc.localDescription.sdp }); } catch (e) { console.error(e); } }
  const tick = () => { clearInterval(clock); const f = () => { if (!C?.t0) return; const s = (Date.now() - C.t0) / 1000 | 0; status(`${s / 60 | 0}:${String(s % 60).padStart(2, '0')}`); }; f(); clock = setInterval(f, 1000); };
  const awake = async () => { try { lock = await navigator.wakeLock?.request('screen'); } catch {} };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && C?.pc) awake(); });
  function end(tell) {
    if (!C) return; const c = C; if (tell && c.id) send('end'); C = null; stopTone(); clearInterval(clock); clearTimeout(c.dead); c.pc?.close(); c.stream?.getTracks().forEach(t => t.stop()); lock?.release?.().catch(() => {}); lock = null;
    $('remoteV').srcObject = $('localV').srcObject = null; $('localV').hidden = true; $('call').hidden = true; delete $('call').dataset.nocam; for (const b of ['cMic', 'cCam']) $(b).setAttribute('aria-pressed', false); changed();
  }
  async function start(id, video) {
    if (C) return; const c = C = { with: id, video, caller: true }; screen('out'); status('Verbinden…');
    try { if (!await getMedia(c)) return; const r = await api('ring', { to: id, video }); if (C !== c) { api('signal', { call: r.call, kind: 'end' }).catch(() => {}); return; } c.id = r.call; status('Gaat over…'); tone(false); awake(); }
    catch (e) { if (C === c) end(); toast(e.message); }
  }
  async function accept() {
    const c = C; if (!c || c.busy) return; c.busy = true; stopTone(); status('Verbinden…');
    try { if (!await getMedia(c)) return; peer(c); await api('signal', { call: c.id, kind: 'accept' }); if (C !== c) return; screen('out'); awake(); } catch (e) { if (C === c) end(true); toast(e.message); }
  }
  async function on(m) {
    if (m.kind === 'ring') { if (C) return; C = { id: m.call, with: m.from, video: m.video }; screen('in'); status(m.video ? 'wil videobellen' : 'belt je'); tone(true); return; }
    const c = C; if (!c || c.id !== m.call) return;
    try {
      if (m.kind === 'end') { const t = { decline: c.caller ? `${who(c.with).name} neemt niet op.` : '', missed: c.caller ? `${who(c.with).name} neemt niet op.` : '', lost: 'De verbinding is verbroken.' }[m.why]; end(); if (t) toast(t); }
      else if (m.kind === 'taken') { if (!c.caller && !c.busy) end(); }
      else if (m.kind === 'accept' && c.caller && !c.pc) { stopTone(); status('Verbinden…'); peer(c); await offer(c); }
      else if (!c.pc) return;
      else if (m.kind === 'offer' && !c.caller) { await c.pc.setRemoteDescription(m.data); await flush(c); await c.pc.setLocalDescription(await c.pc.createAnswer()); send('answer', { type: 'answer', sdp: c.pc.localDescription.sdp }); }
      else if (m.kind === 'answer' && c.caller) { await c.pc.setRemoteDescription(m.data); await flush(c); }
      else if (m.kind === 'ice') { if (c.pc.remoteDescription) await c.pc.addIceCandidate(m.data).catch(() => {}); else c.wait.push(m.data); }
      else if (m.kind === 'cam') { if (m.data?.on) delete $('call').dataset.nocam; else $('call').dataset.nocam = 1; }
    } catch (e) { console.error(e); }
  }
  const flush = async c => { for (const i of c.wait.splice(0)) await c.pc.addIceCandidate(i).catch(() => {}); };
  // Berichten na elkaar verwerken, anders kan een kandidaat het aanbod inhalen.
  let line = Promise.resolve(); const receive = m => { line = line.then(() => on(m)); };
  $('cEnd').onclick = () => end(true); $('cAccept').onclick = accept;
  $('cMic').onclick = () => { const t = C?.stream?.getAudioTracks()[0]; if (!t) return; t.enabled = !t.enabled; $('cMic').setAttribute('aria-pressed', !t.enabled); };
  $('cCam').onclick = () => { const t = C?.stream?.getVideoTracks()[0]; if (!t) return; t.enabled = !t.enabled; $('cCam').setAttribute('aria-pressed', !t.enabled); $('localV').hidden = !t.enabled; send('cam', { on: t.enabled }); };
  $('cFlip').onclick = async () => { const c = C, old = c?.stream?.getVideoTracks()[0]; if (!old || c.flipping) return; c.flipping = true; const next = c.back ? 'user' : 'environment'; old.stop();
    const get = f => navigator.mediaDevices.getUserMedia({ video: { facingMode: f, width: { ideal: 960 }, height: { ideal: 540 } } });
    try { let s; try { s = await get(next); c.back = next !== 'user'; } catch { s = await get(c.back ? 'environment' : 'user'); } const t = s.getVideoTracks()[0]; if (C !== c) return t.stop(); t.enabled = old.enabled; c.stream.removeTrack(old); c.stream.addTrack(t); await c.pc?.getSenders().find(x => x.track === old)?.replaceTrack(t); $('localV').srcObject = c.stream; $('localV').classList.toggle('mir', !c.back); } catch { toast('Camera draaien lukt niet.'); } finally { c.flipping = false; } };
  return { start, receive, get active() { return !!C; } };
}
