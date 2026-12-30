// Video uit de galerij klaarmaken: kleine H.264-video's gaan zo door, de rest wordt opnieuw opgenomen op een kleiner formaat.
export const MAX_SEC = 180, MAX_BYTES = 34e6;
const meta = url => new Promise((ok, no) => { const v = document.createElement('video'); v.playsInline = true; v.preload = 'auto'; const t = setTimeout(() => no(new Error()), 15000); v.onloadedmetadata = () => { clearTimeout(t); ok(v); }; v.onerror = () => { clearTimeout(t); no(new Error()); }; v.src = url; v.load(); });
export async function inspect(file) {
  const url = URL.createObjectURL(file); let v; try { v = await meta(url); } catch { URL.revokeObjectURL(url); throw new Error('Deze video kan niet geopend worden op dit toestel.'); }
  const short = isFinite(v.duration) && v.duration <= MAX_SEC + 1; let ready = null;
  if (short && file.size <= MAX_BYTES && /mp4|quicktime/.test(file.type)) { const s = new TextDecoder('latin1').decode(await file.arrayBuffer()); if (s.includes('avc1')) ready = new Blob([file], { type: 'video/mp4' }); }
  if (short && file.size <= MAX_BYTES && file.type.startsWith('video/webm')) ready = new Blob([file], { type: 'video/webm' });
  return { v, url, ready, sec: v.duration, close() { this.ac?.close().catch(() => {}); v.pause(); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); } };
}
// Moet vanuit een tik beginnen, anders mag de video niet met geluid spelen.
// Snelle manier: de telefoon codeert de video zelf opnieuw met een vaste bitrate, zodat het altijd past.
export function shrink(d, blob, progress) {
  let off = false, conv; const stop = () => { off = true; conv?.cancel().catch(() => {}); };
  const job = (async () => {
    const M = await import('/vendor/mediabunny.mjs'); let sec = d.sec; if (!isFinite(sec)) { const i = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS }); sec = await i.computeDuration(); } sec = Math.max(1, Math.min(MAX_SEC, sec));
    let rate = Math.min(1.8e6, 27e6 * 8 / sec - 128e3), side = 1280;
    for (let n = 0; n < 4; n++) {
      if (off) throw new Error('stop'); const k = Math.min(1, side / Math.max(d.v.videoWidth, d.v.videoHeight)), size = { width: Math.max(2, Math.round(d.v.videoWidth * k / 2) * 2), height: Math.max(2, Math.round(d.v.videoHeight * k / 2) * 2) };
      const mp4 = await M.canEncodeVideo('avc', { ...size, bitrate: Math.round(rate) }), out = new M.Output({ format: mp4 ? new M.Mp4OutputFormat({ fastStart: 'in-memory' }) : new M.WebMOutputFormat(), target: new M.BufferTarget() }), input = new M.Input({ source: new M.BlobSource(blob), formats: M.ALL_FORMATS });
      conv = await M.Conversion.init({ input, output: out, tracks: 'primary', trim: { start: 0, end: sec }, video: { ...size, fit: 'contain', codec: mp4 ? 'avc' : 'vp8', bitrate: Math.round(rate), frameRate: 30, forceTranscode: true, allowRotationMetadata: false }, audio: { bitrate: 96e3 } });
      if (!conv.isValid || conv.discardedTracks.length) throw new Error('kan niet'); conv.onProgress = progress; if (off) throw new Error('stop'); try { await conv.execute(); } catch (e) { throw off ? new Error('stop') : e; }
      const b = new Blob([out.target.buffer], { type: mp4 ? 'video/mp4' : 'video/webm' }); if (b.size <= MAX_BYTES) return b; rate *= 26e6 / b.size; side *= .75;
    }
    throw new Error('kan niet');
  })();
  return { job, stop };
}
// Reserve voor oudere toestellen: de video afspelen en opnieuw opnemen. Sommige telefoons maken het bestand toch te groot. Dan stopt dit met 'opnieuw' en gaat het verder met een lagere q.
export function convert(d, mime, progress, q = 1) {
  const { v } = d, k = Math.min(1, 960 * Math.sqrt(q) / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas'), x = c.getContext('2d'); c.width = Math.round(v.videoWidth * k / 2) * 2; c.height = Math.round(v.videoHeight * k / 2) * 2;
  if (!d.ac) { d.ac = new (window.AudioContext || window.webkitAudioContext)(); d.src = d.ac.createMediaElementSource(v); } const ac = d.ac; ac.resume(); const out = ac.createMediaStreamDestination(); d.src.connect(out); x.drawImage(v, 0, 0, c.width, c.height);
  const s = c.captureStream(30); out.stream.getAudioTracks().forEach(t => s.addTrack(t)); const r = new MediaRecorder(s, { mimeType: mime, videoBitsPerSecond: 1.2e6 * q, audioBitsPerSecond: 96000 }), parts = []; let size = 0; r.ondataavailable = e => { if (e.data.size) { parts.push(e.data); size += e.data.size; } };
  let stop, lock; const total = Math.min(MAX_SEC, isFinite(v.duration) ? v.duration : MAX_SEC); navigator.wakeLock?.request('screen').then(l => { lock = l; }).catch(() => {});
  const job = new Promise((ok, no) => {
    let on = true; const end = err => { if (!on) return; on = false; document.removeEventListener('visibilitychange', hid); v.pause(); r.onstop = () => { s.getTracks().forEach(t => t.stop()); d.src.disconnect(out); lock?.release().catch(() => {}); if (!err && size > MAX_BYTES && q > .06) { d.guess = size; err = new Error('opnieuw'); } err ? no(err) : ok(new Blob(parts, { type: r.mimeType.split(';')[0] })); }; r.state === 'inactive' ? r.onstop() : r.stop(); };
    const hid = () => { if (document.hidden) end(new Error('Gestopt, omdat Spookie niet meer open was. Probeer het opnieuw.')); }; document.addEventListener('visibilitychange', hid); stop = () => end(new Error('stop'));
    const f = () => { if (!on) return; x.drawImage(v, 0, 0, c.width, c.height); progress(Math.min(1, v.currentTime / total)); const guess = v.currentTime > 4 ? size / v.currentTime * total : size; if (guess > 33e6 && q > .06) { d.guess = guess; return end(new Error('opnieuw')); } if (v.ended || v.currentTime >= total) return end(); requestAnimationFrame(f); };
    v.currentTime = 0; v.play().then(() => { r.start(1000); f(); }, () => end(new Error('Deze video speelt niet af op dit toestel.')));
  });
  return { job, stop: () => stop() };
}
