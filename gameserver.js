import { randomBytes, randomInt } from 'node:crypto';
import { QUIZ, WORDS } from './gamedata.js';
import { BUILD, COINS, SPAWN } from './public/level.js';

const LIMITS = { ttt: [2, 2], c4: [2, 2], memory: [2, 6], quiz: [1, 20], draw: [2, 12] };
export const TITLES = { ttt: 'Boter-kaas-en-eieren', c4: 'Vier op een rij', memory: 'Memory', quiz: 'Familiequiz', draw: 'Teken en raad', world: 'Spookie World' };
const SOLO = { snake: 2000, flappy: 5000, g2048: 4e6, bubbels: 5000, blokken: 1e7 };
const LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
const shuffle = a => { for (let i = a.length; i > 1;) { const j = randomInt(i--); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const plain = s => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');

export async function setupGames({ q, live, push, pushAll, tell, everyoneBut }) {
  await q(`create table if not exists fam_scores(game text not null, user_id int not null references fam_users(id) on delete cascade, score int not null, at timestamptz not null default now(), primary key(game,user_id))`);
  await q(`create table if not exists fam_blocks(x int not null, y int not null, z int not null, c int not null, user_id int references fam_users(id) on delete set null, primary key(x,y,z))`);
  const best = (game, id, n) => q('insert into fam_scores values($1,$2,$3) on conflict(game,user_id) do update set score=greatest(fam_scores.score,$3), at=case when $3>fam_scores.score then now() else fam_scores.at end', [game, id, n]).catch(e => console.error('score', e.message));
  const win = (game, id) => q('insert into fam_scores values($1,$2,1) on conflict(game,user_id) do update set score=fam_scores.score+1, at=now()', [game, id]).catch(e => console.error('score', e.message));

  // ---------- tafels ----------
  const rooms = new Map();
  const list = () => [...rooms.values()].map(r => ({ id: r.id, game: r.game, players: r.players, phase: r.phase })).concat(W.size ? [{ id: 'world', game: 'world', players: [...W.keys()], phase: 'play' }] : []);
  const announce = () => pushAll({ t: 'rooms', rooms: list() });
  const sync = r => { for (const id of r.players) push([id], { t: 'game', room: { id: r.id, game: r.game, host: r.host, players: r.players, phase: r.phase, min: LIMITS[r.game][0], view: view(r, id) } }); };
  const later = (r, ms, fn) => { clearTimeout(r.timer); r.timer = setTimeout(() => { if (rooms.get(r.id) === r) fn(); }, ms); };
  const roomOf = id => [...rooms.values()].find(r => r.players.includes(id));
  function view(r, id) {
    const s = r.s; if (!s) return null;
    if (r.game === 'memory') return { cards: s.cards.map((c, i) => s.open.includes(i) || s.won[i] ? c : null), won: s.won, turn: s.turn, score: s.score, winners: s.winners, gone: s.gone };
    if (r.game === 'quiz') { const x = s.qs[s.i]; return { i: s.i, n: s.qs.length, q: x.q, a: x.a, mine: s.ans[id]?.pick ?? null, done: Object.keys(s.ans).map(Number), right: s.show ? x.r : null, picks: s.show ? Object.fromEntries(Object.entries(s.ans).map(([k, v]) => [k, v.pick])) : null, score: s.score, gone: s.gone, left: Math.max(0, s.until - Date.now()) }; }
    if (r.game === 'draw') return { drawer: s.drawer, word: id === s.drawer || s.show ? s.word : null, len: s.word.replace(/\S/g, '_'), guessed: s.guessed, score: s.score, turn: s.turn, turns: s.order.length, show: s.show, gone: s.gone, left: Math.max(0, s.until - Date.now()) };
    return s;
  }
  function begin(r) {
    const P = r.players, zero = Object.fromEntries(P.map(p => [p, 0])); r.phase = 'play'; clearTimeout(r.timer);
    if (r.game === 'ttt' || r.game === 'c4') { r.first = r.first === P[0] ? P[1] : P[0]; r.s = { board: Array(r.game === 'ttt' ? 9 : 42).fill(0), turn: r.first, marks: P.slice(), line: null, winner: 0 }; }
    if (r.game === 'memory') { const e = shuffle(['👻', '🦊', '🐼', '🦁', '🐸', '🐙', '🦄', '🐝', '🍕', '🍉', '⚽', '🚀', '🎸', '🌈', '🍩', '🐢']).slice(0, 10); r.s = { cards: shuffle([...e, ...e]), won: Array(20).fill(0), open: [], turn: P[randomInt(P.length)], score: zero, winners: [] }; }
    if (r.game === 'quiz') { r.s = { qs: shuffle(QUIZ.slice()).slice(0, 10).map(([q, ...a]) => { const o = shuffle(a.slice()); return { q, a: o, r: o.indexOf(a[0]) }; }), i: -1, score: zero, ans: {} }; return nextQ(r); }
    if (r.game === 'draw') { r.s = { order: shuffle(P.length < 4 ? [...P, ...P] : P.slice()), turn: -1, score: zero, words: shuffle(WORDS.slice()) }; return nextDraw(r); }
    sync(r); announce();
  }
  function finish(r, winners) { r.phase = 'end'; clearTimeout(r.timer); if (r.players.length > 1 || r.game === 'quiz') for (const w of winners) win(r.game, w); sync(r); announce(); }
  const tops = s => { const m = Math.max(...Object.values(s)); return m > 0 ? Object.keys(s).filter(k => s[k] === m).map(Number) : []; };
  function nextQ(r) { const s = r.s; if (++s.i >= s.qs.length) { s.i--; s.show = true; return finish(r, tops(s.score)); } s.ans = {}; s.show = false; s.until = Date.now() + 15000; later(r, 15000, () => showQ(r)); sync(r); if (!s.i) announce(); }
  function showQ(r) { const s = r.s; if (s.show) return; s.show = true; for (const [id, a] of Object.entries(s.ans)) if (a.pick === s.qs[s.i].r) s.score[id] = (s.score[id] || 0) + 50 + Math.round(50 * a.left / 15000); later(r, 3500, () => nextQ(r)); sync(r); }
  function nextDraw(r) {
    const s = r.s; do s.turn++; while (s.turn < s.order.length && !r.players.includes(s.order[s.turn]));
    if (s.turn >= s.order.length) { s.turn = s.order.length - 1; s.show = true; return finish(r, tops(s.score)); }
    Object.assign(s, { drawer: s.order[s.turn], word: s.words.pop(), guessed: [], show: false, until: Date.now() + 75000, lines: [] }); later(r, 75000, () => showDraw(r)); push(r.players, { t: 'draw', room: r.id, clear: 1 }); sync(r); if (!s.turn) announce();
  }
  function showDraw(r) { if (r.s.show) return; r.s.show = true; later(r, 4500, () => nextDraw(r)); sync(r); }
  const say = (r, from, text, good) => push(r.players, { t: 'draw', room: r.id, say: { from, text, good } });

  function move(r, id, d) {
    const s = r.s; if (r.phase !== 'play' || !s) return;
    if (r.game === 'ttt' || r.game === 'c4') {
      if (s.turn !== id || !Number.isInteger(d)) return; let at = d;
      if (r.game === 'c4') { if (d < 0 || d > 6) return; at = -1; for (let y = 5; y >= 0; y--) if (!s.board[y * 7 + d]) { at = y * 7 + d; break; } }
      if (at < 0 || at >= s.board.length || s.board[at]) return; s.board[at] = id; s.last = at;
      if (r.game === 'ttt') s.line = LINES.find(l => l.every(i => s.board[i] === id)) || null;
      else { const X = at % 7, Y = at / 7 | 0; for (const [a, b] of [[1, 0], [0, 1], [1, 1], [1, -1]]) { const l = [at]; for (const k of [1, -1]) for (let n = 1; n < 4; n++) { const x = X + a * n * k, y = Y + b * n * k; if (x < 0 || x > 6 || y < 0 || y > 5 || s.board[y * 7 + x] !== id) break; l.push(y * 7 + x); } if (l.length >= 4) s.line = l; } }
      if (s.line) { s.winner = id; return finish(r, [id]); } if (s.board.every(Boolean)) return finish(r, []);
      s.turn = r.players.find(p => p !== id); sync(r);
    } else if (r.game === 'memory') {
      if (s.turn !== id || s.open.length > 1 || !Number.isInteger(d) || !s.cards[d] || s.won[d] || s.open.includes(d)) return; s.open.push(d);
      if (s.open.length === 2) { const [a, b] = s.open; if (s.cards[a] === s.cards[b]) { s.won[a] = s.won[b] = id; s.score[id]++; s.open = []; if (s.won.every(Boolean)) { s.winners = tops(s.score); return finish(r, s.winners); } } else later(r, 1300, () => { s.open = []; pass(r); sync(r); }); }
      sync(r);
    } else if (r.game === 'quiz') {
      if (s.show || s.ans[id] || !Number.isInteger(d) || d < 0 || d > 3) return; s.ans[id] = { pick: d, left: Math.max(0, s.until - Date.now()) }; if (r.players.every(p => s.ans[p])) return showQ(r); sync(r);
    } else if (r.game === 'draw' && d && typeof d === 'object') {
      if (Array.isArray(d.l) && id === s.drawer && !s.show) { const l = d.l.slice(0, 200).map(n => typeof n === 'number' && n >= -1 && n <= 2 ? Math.round(n * 1000) / 1000 : 0), m = { c: Math.min(9, Math.max(0, d.c | 0)), w: d.w === 2 ? 2 : 1, l }; if (s.lines.length < 3000) s.lines.push(m); push(r.players.filter(p => p !== id), { t: 'draw', room: r.id, lines: [m] }); }
      else if (d.clear && id === s.drawer && !s.show) { s.lines = []; push(r.players, { t: 'draw', room: r.id, clear: 1 }); }
      else if (typeof d.g === 'string' && id !== s.drawer && !s.guessed.includes(id)) { const t = d.g.trim().slice(0, 40); if (!t) return;
        if (!s.show && plain(t) === plain(s.word)) { s.guessed.push(id); s.score[id] = (s.score[id] || 0) + 50 + Math.round(50 * Math.max(0, s.until - Date.now()) / 75000); s.score[s.drawer] = (s.score[s.drawer] || 0) + 30; say(r, id, 'heeft het geraden!', 1); if (r.players.every(p => p === s.drawer || s.guessed.includes(p))) showDraw(r); else sync(r); } else say(r, id, t); }
    }
  }
  const pass = r => { r.s.turn = r.players[(r.players.indexOf(r.s.turn) + 1) % r.players.length]; };
  function leave(id) {
    const r = roomOf(id); if (!r) return; const was = r.players.indexOf(id); r.players.splice(was, 1);
    if (!r.players.length) { clearTimeout(r.timer); rooms.delete(r.id); return announce(); }
    if (r.host === id) r.host = r.players[0];
    if (r.phase === 'play') {
      if (r.game === 'ttt' || r.game === 'c4') { r.s.winner = r.players[0]; r.s.gone = true; finish(r, []); }
      else if (r.players.length < LIMITS[r.game][0]) { if (r.game === 'memory') r.s.winners = r.players.slice(); r.s.show = true; r.s.gone = true; finish(r, []); }
      else if (r.game === 'memory' && r.s.turn === id) { r.s.open = []; clearTimeout(r.timer); r.s.turn = r.players[was % r.players.length]; }
      else if (r.game === 'draw' && r.s.drawer === id) showDraw(r);
      else if (r.game === 'quiz' && !r.s.show && r.players.every(p => r.s.ans[p])) showQ(r);
    }
    sync(r); announce();
  }

  // ---------- Spookie World ----------
  const W = new Map(), blocks = new Map((await q('select x,y,z,c from fam_blocks')).map(b => [`${b.x},${b.y},${b.z}`, b])); let gone = {}, tag = null, moved = false;
  const wall = (m, not) => push([...W.keys()].filter(i => i !== not), { t: 'w', ...m });
  function exitWorld(id) { if (!W.delete(id)) return; if (tag?.it === id) { const p = [...W.keys()]; if (p.length < 2) endTag(); else { tag.it = p[randomInt(p.length)]; tag.at = Date.now(); wall({ k: 'tag', it: tag.it, left: tag.until - Date.now() }); } } else if (tag && W.size < 2) endTag(); wall({ k: 'out', id }); announce(); }
  function endTag() { if (!tag) return; const s = tag.time, p = [...W.keys()].filter(i => i in s), m = Math.min(...p.map(i => s[i])), w = p.length > 1 ? p.filter(i => s[i] === m) : []; tag = null; for (const i of w) win('tikkertje', i); wall({ k: 'tagend', win: w }); }
  setInterval(() => {
    if (!W.size) return; const now = Date.now();
    if (tag) { tag.time[tag.it] = (tag.time[tag.it] || 0) + 100; const a = W.get(tag.it); if (now > tag.until) endTag(); else if (a && now - tag.at > 2500) for (const [id, b] of W) if (id !== tag.it && Math.hypot(a.p[0] - b.p[0], a.p[1] - b.p[1], a.p[2] - b.p[2]) < 1.9) { tag.it = id; tag.at = now; wall({ k: 'tag', it: id, left: tag.until - now }); break; } }
    if (moved) { moved = false; wall({ k: 'pos', P: Object.fromEntries([...W].map(([i, w]) => [i, w.p])) }); }
  }, 100).unref();
  const num = (v, a, b) => typeof v === 'number' && Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : 0;
  function world(id, m) {
    if (m.k === 'in') { if (roomOf(id)) leave(id); const fresh = !W.has(id); W.set(id, { p: [...SPAWN, 0], coins: W.get(id)?.coins || 0 }); push([id], { t: 'w', k: 'hello', now: Date.now(), blocks: [...blocks.values()].map(b => [b.x, b.y, b.z, b.c]), gone: Object.keys(gone).map(Number), P: Object.fromEntries([...W].map(([i, w]) => [i, w.p])), tag: tag && { it: tag.it, left: tag.until - Date.now() } }); wall({ k: 'pos', P: { [id]: SPAWN.concat(0) } }, id); if (fresh) announce(); return; }
    const me = W.get(id); if (!me) return;
    if (m.k === 'p' && Array.isArray(m.p)) { me.p = [num(m.p[0], -200, 200), num(m.p[1], -100, 300), num(m.p[2], -200, 200), num(m.p[3], -10, 10)].map(n => Math.round(n * 100) / 100); moved = true; }
    else if (m.k === 'out') exitWorld(id);
    else if (m.k === 'coin') { const c = COINS[m.i]; if (!Number.isInteger(m.i) || !c || gone[m.i] || Math.hypot(me.p[0] - c[0], me.p[1] - c[1], me.p[2] - c[2]) > 5) return; const n = m.i; gone[n] = 1; me.coins++; best('munten', id, me.coins); wall({ k: 'coin', i: n, id, n: me.coins }); setTimeout(() => { delete gone[n]; wall({ k: 'coinback', i: n }); }, 25e3).unref(); }
    else if (m.k === 'emo' && ['👋', '😂', '❤️', '👍', '😱', '💃'].includes(m.e)) wall({ k: 'emo', id, e: m.e });
    else if (m.k === 'tag') { if (tag) return; const p = [...W.keys()]; if (p.length < 2) return push([id], { t: 'w', k: 'msg', text: 'Voor tikkertje moet er nog iemand in de wereld zijn.' }); tag = { it: p[randomInt(p.length)], at: Date.now(), until: Date.now() + 120e3, time: Object.fromEntries(p.map(i => [i, 0])) }; wall({ k: 'tag', it: tag.it, left: 120e3, start: 1 }); }
    else if (m.k === 'start') me.t0 = Date.now();
    else if (m.k === 'finish') { if (!me.t0 || me.p[1] < 25) return; const ms = Date.now() - me.t0; me.t0 = 0; if (ms < 15000) return; best('parkour', id, -ms); wall({ k: 'finish', id, ms }); }
    else if (m.k === 'put' || m.k === 'del') { const [x, y, z] = [m.x, m.y, m.z]; if (![x, y, z].every(Number.isInteger) || Math.abs(x) > BUILD.max || Math.abs(z) > BUILD.max || y < 0 || y > BUILD.top || Math.hypot(me.p[0] - x, me.p[1] - y, me.p[2] - z) > 16) return; const key = `${x},${y},${z}`;
      if (m.k === 'del') { if (!blocks.delete(key)) return; wall({ k: 'del', x, y, z }); q('delete from fam_blocks where x=$1 and y=$2 and z=$3', [x, y, z]).catch(e => console.error('blok', e.message)); }
      else { if (blocks.has(key)) return; if (blocks.size >= BUILD.cap) return push([id], { t: 'w', k: 'msg', text: 'De wereld is vol. Haal eerst blokken weg.' }); if (Math.hypot(x - SPAWN[0], z - SPAWN[2]) < 3) return push([id], { t: 'w', k: 'msg', text: 'Hier begint iedereen, bouw iets verderop.' }); const c = Math.min(9, Math.max(0, m.c | 0)); blocks.set(key, { x, y, z, c }); wall({ k: 'put', x, y, z, c }); q('insert into fam_blocks values($1,$2,$3,$4,$5) on conflict do nothing', [x, y, z, c, id]).catch(e => console.error('blok', e.message)); } }
  }

  // ---------- berichten van de app ----------
  const invited = new Map();
  function invite(me, game, go) { const k = me.id + game; if (Date.now() - (invited.get(k) || 0) < 5 * 60e3) return; invited.set(k, Date.now()); everyoneBut(me.id).then(ids => tell(ids, { title: '🎮 ' + TITLES[game], body: `${me.name} wil spelen. Doe mee!`, tag: 'game', go })).catch(() => {}); }
  function message(ws, me, m) {
    const now = Date.now(); if (now - (ws.gt || 0) > 1000) { ws.gt = now; ws.gn = 0; } if (++ws.gn > 60) return;
    if (m.t === 'w') { ws.play = true; world(me.id, m); if (m.k === 'in') invite(me, 'world', 'games'); return; }
    const r = rooms.get(m.room);
    if (m.t === 'rooms') push([me.id], { t: 'rooms', rooms: list() });
    else if (m.t === 'create' && Object.hasOwn(LIMITS, m.game)) { ws.play = true; leave(me.id); exitWorld(me.id); const n = { id: randomBytes(6).toString('hex'), game: m.game, host: me.id, players: [me.id], phase: 'wait', s: null }; rooms.set(n.id, n); sync(n); announce(); invite(me, m.game, 'games'); }
    else if (m.t === 'join') { ws.play = true; if (!r) return push([me.id], { t: 'game', closed: m.room }); if (!r.players.includes(me.id)) { if (r.players.length >= LIMITS[r.game][1] || (r.phase === 'play' && r.game !== 'quiz' && r.game !== 'draw')) return push([me.id], { t: 'game', closed: m.room, full: 1 }); leave(me.id); exitWorld(me.id); r.players.push(me.id); if (r.s?.score && !(me.id in r.s.score)) r.s.score[me.id] = 0; } sync(r); announce(); if (r.game === 'draw' && r.s?.lines) for (let i = 0; i < r.s.lines.length; i += 100) push([me.id], { t: 'draw', room: r.id, clear: !i, lines: r.s.lines.slice(i, i + 100) }); }
    else if (m.t === 'leave') leave(me.id);
    else if (r?.players.includes(me.id)) { if (m.t === 'start' && r.phase !== 'play' && r.players.length >= LIMITS[r.game][0]) begin(r); else if (m.t === 'move') move(r, me.id, m.d); }
  }
  // Even geen verbinding? Dan houdt je plek 15 seconden stand.
  const closed = id => setTimeout(() => { if (![...(live.get(id) || [])].some(w => w.play)) { leave(id); exitWorld(id); } }, 15e3).unref();
  return { message, closed, removed: id => { leave(id); exitWorld(id); },
    async score(me, game, n) { if (!Object.hasOwn(SOLO, game) || !Number.isInteger(n) || n < 1 || n > SOLO[game]) return; await best(game, me.id, n); },
    scores: () => q('select game,user_id u,score s from (select *, row_number() over(partition by game order by score desc, at) r from fam_scores) x where r<=10 order by game,r'),
    async clearWorld() { blocks.clear(); await q('delete from fam_blocks'); wall({ k: 'clear' }); } };
}
