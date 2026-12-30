// Camera -> WebGL-filter -> 2D-canvas met lens. Alles gebeurt op het toestel zelf.
export const FILTERS = [
  ['Gewoon', '✨'], ['Hond', '🐶', 'hond'], ['Kat', '🐱', 'kat'], ['Bril', '😎', 'bril'], ['Kroon', '👑', 'kroon'], ['Verliefd', '😍', 'hart'], ['Spookjes', '👻', 'spook'],
  ['Warm', '🌅', 0, 1], ['Koel', '🧊', 0, 2], ['Zwart-wit', '🎞️', 0, 3], ['Retro', '📼', 0, 4], ['Neon', '🌈', 0, 5], ['Pixel', '👾', 0, 6], ['Bolle kop', '🐡', 0, 7], ['Spiegel', '🪞', 0, 8], ['Golf', '🌊', 0, 9]
];
const W = 720, H = 1280;
const FRAG = `precision highp float;varying vec2 v;uniform sampler2D t;uniform vec2 crop;uniform float mir,time;uniform int m;
vec3 s(vec2 p){p=clamp(p,0.,1.);if(mir>.5)p.x=1.-p.x;return texture2D(t,(p-.5)*crop+.5).rgb;}
float l(vec3 c){return dot(c,vec3(.3,.59,.11));}
void main(){vec2 p=v;
if(m==6)p=(floor(p*vec2(54.,96.))+.5)/vec2(54.,96.);
if(m==7){vec2 d=(p-vec2(.5,.45))*vec2(1.,1.78);float r=length(d);if(r<.55)p=vec2(.5,.45)+(p-vec2(.5,.45))*mix(.45,1.,smoothstep(0.,.55,r));}
if(m==8)p.x=p.x<.5?p.x:1.-p.x;
if(m==9)p.x+=sin(p.y*18.+time*3.)*.025;
vec3 c=s(p);
if(m==1)c=pow(c,vec3(.88,.97,1.12))*vec3(1.08,1.,.88);
if(m==2)c=pow(c,vec3(1.1,.98,.88))*vec3(.92,1.,1.08);
if(m==3)c=vec3(smoothstep(.05,.92,l(c)));
if(m==4){float g=l(c);c=mix(c,vec3(g)*vec3(1.12,.95,.7),.7)*(1.-.75*dot(v-.5,v-.5)*1.6);c+=.05+.02*sin(v.y*900.);}
if(m==5){vec2 e=vec2(.0028,.0016);float gx=l(s(p+vec2(e.x,0.)))-l(s(p-vec2(e.x,0.)));float gy=l(s(p+vec2(0.,e.y)))-l(s(p-vec2(0.,e.y)));
 float g=min(1.,length(vec2(gx,gy))*5.);c=c*.22+g*(.55+.45*cos(6.28*(vec3(0.,.33,.67)+v.y+time*.15)));}
gl_FragColor=vec4(c,1.);}`;

export class Camera {
  constructor(canvas, onStatus) {
    this.c = canvas; canvas.width = W; canvas.height = H; this.x = canvas.getContext('2d'); this.status = onStatus;
    this.v = document.createElement('video'); this.v.muted = true; this.v.playsInline = true;
    this.facing = 'user'; this.f = 0; this.run = 0; this.pts = null; this.initGL();
  }
  initGL() {
    this.g = document.createElement('canvas'); this.g.width = W; this.g.height = H;
    const gl = this.gl = this.g.getContext('webgl', { preserveDrawingBuffer: true }); if (!gl) return;
    this.g.addEventListener('webglcontextlost', e => { e.preventDefault(); this.gl = null; }); this.g.addEventListener('webglcontextrestored', () => this.initGL());
    const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(o)); return o; };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x,-a.y)*.5+.5;gl_Position=vec4(a,0.,1.);}')); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); gl.useProgram(p); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, w] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, w);
    this.u = Object.fromEntries(['crop', 'mir', 'time', 'm'].map(n => [n, gl.getUniformLocation(p, n)])); gl.viewport(0, 0, W, H);
  }
  async start() {
    this.stop(); const run = this.run;
    if (!navigator.mediaDevices?.getUserMedia) return this.status('Deze browser geeft geen toegang tot de camera.');
    const video = { facingMode: this.facing, width: { ideal: 1280 }, height: { ideal: 720 } }; let s;
    this.status('Camera starten…');
    try { s = await navigator.mediaDevices.getUserMedia({ video, audio: true }); }
    catch { try { s = await navigator.mediaDevices.getUserMedia({ video }); } catch (e) {
      if (run === this.run) this.status(e.name === 'NotAllowedError' ? 'Geef in je browser toestemming voor de camera, of kies hieronder een foto.' : 'Geen camera gevonden. Kies hieronder een foto.'); return; } }
    if (run !== this.run) return s.getTracks().forEach(t => t.stop());
    this.s = s; this.v.srcObject = s; await this.v.play().catch(() => {});
    if (run !== this.run) return;
    this.status(''); const loop = () => { if (run !== this.run) return; this.draw(); requestAnimationFrame(loop); }; loop();
  }
  stop() { this.run++; this.s?.getTracks().forEach(t => t.stop()); this.s = null; this.v.srcObject = null; this.pts = null; }
  flip() { this.facing = this.facing === 'user' ? 'environment' : 'user'; return this.start(); }
  pick(i) { this.f = i; this.pts = null; if (FILTERS[i][2]) this.loadFace(); }
  loadFace() {
    return this.loading ??= (async () => {
      this.status('Filter laden…');
      try {
        const { FaceDetector } = await import('/vendor/vision.mjs');
        this.face = await FaceDetector.createFromOptions({ wasmLoaderPath: '/vendor/wasm.js', wasmBinaryPath: '/vendor/wasm.wasm' }, { baseOptions: { modelAssetPath: '/vendor/face.tflite', delegate: 'CPU' }, runningMode: 'VIDEO', minDetectionConfidence: .5 });
        if (this.s) this.status('');
      } catch (e) { console.error(e); this.loading = null; if (this.s) { this.status('Dit filter kon niet laden. Probeer het opnieuw.'); setTimeout(() => this.s && this.status(''), 3000); } }
    })();
  }
  draw() {
    const v = this.v, x = this.x, now = performance.now(); if (v.readyState < 2 || !v.videoWidth) return;
    const a = v.videoWidth / v.videoHeight, b = W / H, crop = a > b ? [b / a, 1] : [1, a / b], mir = this.facing === 'user', [, , lens, mode] = FILTERS[this.f], gl = this.gl;
    if (gl) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, v);
      gl.uniform2fv(this.u.crop, crop); gl.uniform1f(this.u.mir, mir ? 1 : 0); gl.uniform1f(this.u.time, now / 1000 % 1000); gl.uniform1i(this.u.m, mode || 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); x.drawImage(this.g, 0, 0);
    } else {
      x.save(); if (mir) { x.translate(W, 0); x.scale(-1, 1); }
      x.drawImage(v, v.videoWidth * (1 - crop[0]) / 2, v.videoHeight * (1 - crop[1]) / 2, v.videoWidth * crop[0], v.videoHeight * crop[1], 0, 0, W, H); x.restore();
    }
    if (!lens || !this.face) return;
    if (!this.skip) {
      // Zoek in een vierkant uit het zichtbare beeld; zo is een gezicht op armlengte groot genoeg. Niets gevonden? Dan een ander vierkant.
      const D = this.d ??= Object.assign(document.createElement('canvas'), { width: 320, height: 320 }), top = [40, 300, 560][this.win ??= 0], k = W / 320;
      (this.dx ??= D.getContext('2d', { willReadFrequently: true })).drawImage(this.c, 0, top, W, W, 0, 0, 320, 320);
      const next = this.face.detectForVideo(D, now).detections.map(d => d.keypoints.slice(0, 4).map(p => [p.x * 320 * k, p.y * 320 * k + top])).sort((p, r) => p[0][0] - r[0][0]);
      if (!next.length) this.win = (this.win + 1) % 3;
      // Vloeiend volgen: meng met de vorige stand als het om dezelfde gezichten gaat.
      if (next.length) { this.lost = 0; this.pts = this.pts?.length === next.length ? next.map((f, i) => f.map((p, j) => p.map((n, k) => { const o = this.pts[i][j][k]; return Math.abs(n - o) > 150 ? n : o + (n - o) * .6; }))) : next; }
      else if (++this.lost > 6) this.pts = null;
    }
    this.skip = !this.skip; this.pts?.forEach(p => lensOn(x, lens, p, now / 1000));
  }
  photo() { return new Promise((ok, no) => this.c.toBlob(b => b ? ok(b) : no(new Error('foto')), 'image/jpeg', .85)); }
  get mime() { return window.MediaRecorder && this.c.captureStream ? ['video/mp4;codecs=avc1.42E01F,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp8,opus', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m)) : null; }
  record() {
    const s = this.c.captureStream(30); this.s.getAudioTracks().forEach(t => s.addTrack(t));
    const r = this.rec = new MediaRecorder(s, { mimeType: this.mime, videoBitsPerSecond: 1.2e6, audioBitsPerSecond: 96000 }), parts = [];
    r.ondataavailable = e => e.data.size && parts.push(e.data);
    this.done = new Promise(ok => { r.onstop = () => { s.getVideoTracks().forEach(t => t.stop()); ok(new Blob(parts, { type: r.mimeType.split(';')[0] })); }; }); r.start(500);
  }
  finish() { if (this.rec?.state === 'recording') this.rec.stop(); return this.done; }
}

const el = (x, X, Y, a, b, r = 0) => { x.beginPath(); x.ellipse(X, Y, a, b, r, 0, 7); x.fill(); };
function heart(x, X, Y, s) { x.save(); x.translate(X, Y); x.scale(s, s); x.beginPath(); x.moveTo(0, .4); x.bezierCurveTo(-1, -.3, -.5, -.9, 0, -.4); x.bezierCurveTo(.5, -.9, 1, -.3, 0, .4); x.fill(); x.restore(); }
// Rekent in 'oogafstanden': (0,0) is precies tussen de ogen.
function lensOn(x, kind, [e1, e2, nose, mouth], t) {
  const [L, R] = e1[0] < e2[0] ? [e1, e2] : [e2, e1], cx = (L[0] + R[0]) / 2, cy = (L[1] + R[1]) / 2, d = Math.hypot(R[0] - L[0], R[1] - L[1]), a = Math.atan2(R[1] - L[1], R[0] - L[0]);
  if (d < 12) return;
  const loc = p => { const X = p[0] - cx, Y = p[1] - cy; return [(X * Math.cos(a) + Y * Math.sin(a)) / d, (Y * Math.cos(a) - X * Math.sin(a)) / d]; };
  const n = loc(nose), m = loc(mouth); x.save(); x.translate(cx, cy); x.rotate(a); x.scale(d, d); x.lineCap = x.lineJoin = 'round';
  if (kind === 'hond') {
    for (const s of [-1, 1]) { x.save(); x.scale(s, 1); x.fillStyle = '#7a4a2b'; el(x, 1.12, -1.05, .38, .78, -.45 + Math.sin(t * 3) * .04); x.fillStyle = '#d9a184'; el(x, 1.15, -.95, .19, .52, -.45); x.restore(); }
    x.fillStyle = '#ff7d90'; x.beginPath(); x.roundRect(m[0] - .2, m[1] + .02, .4, .68 + Math.sin(t * 6) * .05, .2); x.fill(); x.strokeStyle = '#d9536a'; x.lineWidth = .03; x.beginPath(); x.moveTo(m[0], m[1] + .08); x.lineTo(m[0], m[1] + .45); x.stroke();
    x.fillStyle = '#241a18'; el(x, n[0], n[1], .3, .21); x.fillStyle = '#ffffff99'; el(x, n[0] - .1, n[1] - .08, .08, .04, -.4);
  } else if (kind === 'kat') {
    for (const s of [-1, 1]) { x.save(); x.scale(s, 1); for (const [c, i] of [['#2b2730', 0], ['#ff9fb0', .17]]) { x.fillStyle = c; x.beginPath(); x.moveTo(.35 + i, -1.1 + i * .3); x.lineTo(1.12 - i * .2, -2.05 + i * 1.7); x.lineTo(1.35 - i * .7, -.82 - i * .3); x.closePath(); x.fill(); } x.restore(); }
    x.fillStyle = '#ff8fa3'; x.beginPath(); x.moveTo(n[0] - .16, n[1] - .1); x.lineTo(n[0] + .16, n[1] - .1); x.lineTo(n[0], n[1] + .1); x.closePath(); x.fill();
    x.strokeStyle = '#fff'; x.lineWidth = .035; for (const s of [-1, 1]) for (const k of [-1, 0, 1]) { x.beginPath(); x.moveTo(n[0] + s * .42, n[1] + .16 + k * .1); x.lineTo(n[0] + s * 1.25, n[1] + .12 + k * .24); x.stroke(); }
  } else if (kind === 'bril') {
    x.fillStyle = '#15171c'; x.strokeStyle = '#15171c'; x.lineWidth = .1; for (const s of [-1, 1]) { x.beginPath(); x.roundRect(s * .53 - .43, -.3, .86, .66, [.12, .12, .3, .3]); x.fill(); x.beginPath(); x.moveTo(s * .9, -.18); x.lineTo(s * 1.25, -.22); x.stroke(); }
    x.beginPath(); x.moveTo(-.15, -.16); x.lineTo(.15, -.16); x.stroke(); x.strokeStyle = '#ffffff70'; x.lineWidth = .07; for (const s of [-1, 1]) { x.beginPath(); x.moveTo(s * .53 - .22, .14); x.lineTo(s * .53 + .02, -.16); x.stroke(); }
  } else if (kind === 'kroon') {
    x.fillStyle = '#ffc93c'; x.strokeStyle = '#d99a1c'; x.lineWidth = .05; x.beginPath(); x.moveTo(-1, -1.05); x.lineTo(-1.12, -2); x.lineTo(-.5, -1.55); x.lineTo(0, -2.2); x.lineTo(.5, -1.55); x.lineTo(1.12, -2); x.lineTo(1, -1.05); x.quadraticCurveTo(0, -1.25, -1, -1.05); x.fill(); x.stroke();
    for (const [X, Y, c] of [[-1.12, -2, '#ff5d73'], [0, -2.2, '#4fc3f7'], [1.12, -2, '#ff5d73'], [0, -1.42, '#e0405e'], [-.55, -1.36, '#43b58a'], [.55, -1.36, '#43b58a']]) { x.fillStyle = c; el(x, X, Y, .11, .11); }
  } else if (kind === 'hart') {
    x.fillStyle = '#ff6f8f70'; for (const s of [-1, 1]) el(x, s * .82, n[1] + .1, .3, .2);
    for (let i = 0; i < 7; i++) { const k = (t * .35 + i / 7) % 1; x.globalAlpha = Math.sin(k * Math.PI); x.fillStyle = i % 2 ? '#ff4d6d' : '#ff9db1'; heart(x, Math.sin(i * 2.4) * 1.5 + Math.sin(t * 2 + i) * .1, -.5 - k * 2, .35 + i % 3 * .1); }
  } else if (kind === 'spook') {
    for (let i = 0; i < 4; i++) { const k = t * 1.3 + i * Math.PI / 2, X = Math.cos(k) * 1.6, Y = -1.45 + Math.sin(k) * .3, s = .42 + Math.sin(k) * .1; x.save(); x.translate(X, Y); x.scale(s, s); x.fillStyle = '#fffdf5e8'; x.beginPath(); x.arc(0, -.1, .7, Math.PI, 0); x.lineTo(.7, .8); for (let j = 0; j < 3; j++) x.quadraticCurveTo(.47 - j * .467, .5, .233 - j * .467, .8); x.closePath(); x.fill(); x.fillStyle = '#10231f'; el(x, -.24, -.1, .1, .14); el(x, .24, -.1, .1, .14); x.fillStyle = '#ff8a65'; el(x, 0, .2, .13, .09); x.restore(); }
  }
  x.restore();
}
