// De wereld als lijst blokken. p = midden, s = afmeting. Gedeeld door spel en test.
export const PHYS = { g: 28, jump: 11, speed: 7, bounce: 19, w: .7, h: 1.8 };
export const SPAWN = [0, .1, 14], R = 32, BUILD = { max: 30, top: 14, cap: 1500 };
export const PALET = ['#ff8a65', '#ffc93c', '#43d17d', '#4fc3f7', '#b388ff', '#f06292', '#f3f0e6', '#8d6e63', '#546e7a', '#263238'];
const B = []; const box = (x, y, z, w, h, d, c, k, o) => B.push({ p: [x, y, z], s: [w, h, d], c, k: k || 'solid', ...o });
box(0, -1, 0, R * 2, 2, R * 2, '#58b368', 'grass'); box(0, -4, 0, R * 1.7, 4, R * 1.7, '#8a6a4a');
box(0, .05, 2, 5, .1, 60, '#d9c79a'); box(0, .06, 4, 44, .1, 4, '#d9c79a');
// huizen met een dak waar je op kunt
for (const [x, z, c, r] of [[-17, 12, '#f2c6a0', '#c0503f'], [17, 12, '#a8d5e8', '#3f6fc0']]) {
  box(x - 3.75, 2, z, .5, 4, 8, c); box(x + 3.75, 2, z, .5, 4, 8, c); box(x, 2, z + 3.75, 7, 4, .5, c); box(x - 2.4, 2, z - 3.75, 2.3, 4, .5, c); box(x + 2.4, 2, z - 3.75, 2.3, 4, .5, c); box(x, 3.6, z - 3.75, 2.5, .8, .5, c);
  box(x, 4.25, z, 9, .5, 9, r); box(x, 4.8, z, 6.5, .6, 6.5, r); box(x, 5.4, z, 4, .6, 4, r); for (let i = 0; i < 4; i++) box(x + 5.5, .55 + i * 1.05, z + 3 - i * 1.8, 1.6, .5, 1.6, '#e9dcc0');
}
for (const [x, z, h] of [[-26, 24, 3], [-22, -8, 4], [25, 25, 4], [26, -4, 3], [-9, 24, 3], [10, 26, 4], [-27, 3, 3.5], [23, -20, 3.5], [-12, -24, 3]]) { box(x, h / 2, z, .9, h, .9, '#7a5535'); box(x, h + 1, z, 4, 2.2, 4, '#2f9e5b'); box(x, h + 2.6, z, 2.4, 1.4, 2.4, '#3bb56c'); }
for (const [x, z] of [[-8, 9], [8, 9], [-24, -20], [26, 6]]) box(x, .2, z, 3, .4, 3, '#f06292', 'pad');
// zwevende eilandjes boven de trampolines
box(-8, 5.6, 14, 5, .6, 4, '#58b368'); box(8, 5.6, 14, 5, .6, 4, '#58b368'); box(0, 7, 15.5, 7, .6, 4, '#ffc93c');
// parkour: een spiraal boven de afgrond
export const C = [0, -48], N = 34; export const COURSE = [];
const kinds = { 4: 'move', 7: 'check', 9: 'blink', 11: 'lava', 13: 'move', 15: 'blink', 16: 'blink', 18: 'check', 20: 'move', 21: 'small', 22: 'small', 24: 'lava', 26: 'blink', 27: 'move', 29: 'check', 31: 'small', 32: 'blink' };
const hue = i => ['#ff8a65', '#ffc93c', '#43d17d', '#4fc3f7', '#b388ff', '#f06292'][i % 6];
for (let i = 0; i < N; i++) {
  const a = i * .33, k = kinds[i], w = i === 0 ? 5 : k === 'small' ? 1.7 : k === 'lava' ? 3.2 : k === 'check' ? 3.2 : 2.6, x = C[0] + Math.sin(a) * 14, z = C[1] + Math.cos(a) * 14, y = i * .85;
  const o = k === 'move' ? { ax: [Math.sin(a), Math.cos(a)], amp: 1.6, per: 4.5, ph: i } : k === 'blink' ? { per: 5, on: 3.4, ph: i * 1.3 } : k === 'check' ? { n: i } : {};
  COURSE.push(B.length); box(x, y, z, w, .6, w, k === 'check' ? '#f3f0e6' : i === 0 ? '#f3f0e6' : hue(i), i === 0 ? 'start' : k === 'lava' || k === 'small' ? 'solid' : k, o);
  if (k === 'lava') box(x, y + .55, z, .9, .5, .9, '#ff3b1f', 'lava');
}
{ const a = (N - .4) * .33, y = N * .85; COURSE.push(B.length); box(C[0] + Math.sin(a) * 10, y, C[1] + Math.cos(a) * 10, 2.6, .6, 2.6, '#ffc93c'); COURSE.push(B.length); box(C[0], y + .85, C[1], 13, .6, 13, '#ffd54f', 'finish'); box(C[0], y + 3, C[1], 1, 3.7, 1, '#f3f0e6'); box(C[0], y + 5.2, C[1], 3, 1, 3, '#ff8a65'); }
export const BOXES = B;
export const COINS = [[0, 1, -8], [0, 1, -16], [0, 1, -24], [-17, 1, 12], [17, 1, 12], [-17, 7, 12], [17, 7, 12], [-8, 7.2, 14], [8, 7.2, 14], [0, 8.6, 15.5], [-24, 8, -20], [26, 8, 6], [-28, 1, 28], [28, 1, 28], [-28, 1, -28], [28, 1, -28], [14, 1, -14], [-14, 1, -14], [12, 1, 0], [-12, 1, 0], [-22, 1, 20], [22, 1, 20], [-4, 1, 28], [4, 1, -29]];
export const offset = (b, t) => { if (b.k !== 'move') return [0, 0]; const s = Math.sin((t / b.per) * Math.PI * 2 + b.ph) * b.amp; return [b.ax[0] * s, b.ax[1] * s]; };
export const solid = (b, t) => b.k !== 'blink' || ((t + b.ph) % b.per + b.per) % b.per < b.on;
