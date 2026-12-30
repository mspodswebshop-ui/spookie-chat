// Video uit de galerij klaarmaken: kleine H.264-video's gaan zo door, de rest wordt opnieuw opgenomen op een kleiner formaat.
export const MAX_SEC = 180, MAX_BYTES = 34e6;
const meta = url => new Promise((ok, no) => { const v = document.createElement('video'); v.playsInline = true; v.preload = 'auto'; const t = setTimeout(() => no(new Error()), 15000); v.onloadeddata = () => { clearTimeout(t); ok(v); }; v.onerror = () => { clearTimeout(t); no(new Error()); }; v.src = url; v.load(); });
export async function inspect(file) {
  const url = URL.createObjectURL(file); let v; try { v = await meta(url); } catch { URL.revokeObjectURL(url); throw new Error('Deze video kan niet geopend worden op dit toestel.'); }
  const short = isFinite(v.duration) && v.duration <= MAX_SEC + 1; let ready = null;
  if (short && file.size <= MAX_BYTES && /mp4|quicktime/.test(file.type)) { const s = new TextDecoder('latin1').decode(await file.arrayBuffer()); if (s.includes('avc1')) ready = new Blob([file], { type: 'video/mp4' }); }
  if (short && file.size <= MAX_BYTES && file.type.startsWith('video/webm')) ready = new Blob([file], { type: 'video/webm' });
  return { v, url, ready, sec: v.duration, close() { v.pause(); v.removeAttribute('src'); v.load(); URL.revokeObjectURL(url); } };
}
// Moet vanuit een tik beginnen, anders mag de video niet met geluid spelen.
export function convert({ v }, mime, progress) {
  const k = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas'), x = c.getContext('2d'); c.width = Math.round(v.videoWidth * k / 2) * 2; c.height = Math.round(v.videoHeight * k / 2) * 2;
  const ac = new (window.AudioContext || window.webkitAudioContext)(); ac.resume(); const out = ac.createMediaStreamDestination(); ac.createMediaElementSource(v).connect(out); x.drawImage(v, 0, 0, c.width, c.height);
  const s = c.captureStream(30); out.stream.getAudioTracks().forEach(t => s.addTrack(t)); const r = new MediaRecorder(s, { mimeType: mime, videoBitsPerSecond: 1.2e6, audioBitsPerSecond: 96000 }), parts = []; r.ondataavailable = e => e.data.size && parts.push(e.data);
  let stop, lock; const total = Math.min(MAX_SEC, isFinite(v.duration) ? v.duration : MAX_SEC); navigator.wakeLock?.request('screen').then(l => { lock = l; }).catch(() => {});
  const job = new Promise((ok, no) => {
    let on = true; const end = err => { if (!on) return; on = false; document.removeEventListener('visibilitychange', hid); v.pause(); r.onstop = () => { s.getTracks().forEach(t => t.stop()); ac.close().catch(() => {}); lock?.release().catch(() => {}); err ? no(err) : ok(new Blob(parts, { type: r.mimeType.split(';')[0] })); }; r.state === 'inactive' ? r.onstop() : r.stop(); };
    const hid = () => { if (document.hidden) end(new Error('Gestopt, omdat Spookie niet meer open was. Probeer het opnieuw.')); }; document.addEventListener('visibilitychange', hid); stop = () => end(new Error('stop'));
    const f = () => { if (!on) return; x.drawImage(v, 0, 0, c.width, c.height); progress(Math.min(1, v.currentTime / total)); if (v.ended || v.currentTime >= total) return end(); requestAnimationFrame(f); };
    v.currentTime = 0; v.play().then(() => { r.start(1000); f(); }, () => end(new Error('Deze video speelt niet af op dit toestel.')));
  });
  return { job, stop: () => stop() };
}
