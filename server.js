import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createHash, randomInt } from 'node:crypto';
import { WebSocketServer } from 'ws';

const PORT = process.env.PORT || 3000;
const HISTORY = 200, DAYS = 30;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
const hash = s => createHash('sha256').update(s).digest('hex');
const newCode = () => Array.from({ length: 12 }, () => ALPHABET[randomInt(ALPHABET.length)]).join('');
const text = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';

// Opslag: Postgres als DATABASE_URL is ingesteld, anders alleen in het geheugen.
async function openStore() {
  if (!process.env.DATABASE_URL) {
    console.warn('Geen DATABASE_URL: berichten verdwijnen bij een herstart.');
    const rooms = new Map(); let id = 0;
    return {
      create: async (r, title) => { rooms.set(r, { title, msgs: [] }); },
      room: async r => rooms.get(r),
      history: async r => rooms.get(r).msgs,
      add: async (r, m) => {
        const msg = { id: ++id, ...m, at: Date.now() }, list = rooms.get(r).msgs;
        list.push(msg); if (list.length > HISTORY) list.shift();
        return msg;
      }
    };
  }
  const { default: pg } = await import('pg');
  const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  db.on('error', e => console.error('database', e.message));
  await db.query(`create table if not exists chat_rooms(id text primary key, title text not null, created_at timestamptz not null default now());
    create table if not exists chat_messages(id bigserial primary key, room_id text not null references chat_rooms(id) on delete cascade,
      author text not null, name text not null, body text not null, created_at timestamptz not null default now());
    create index if not exists chat_messages_room on chat_messages(room_id, id desc);`);
  const clean = () => db.query(`delete from chat_messages where created_at < now() - make_interval(days => $1)`, [DAYS]).catch(e => console.error('opschonen', e.message));
  clean(); setInterval(clean, 864e5).unref();
  const row = m => ({ id: Number(m.id), who: m.author, name: m.name, body: m.body, at: +m.created_at });
  return {
    create: (r, title) => db.query('insert into chat_rooms(id,title) values($1,$2)', [r, title]),
    room: async r => (await db.query('select title from chat_rooms where id=$1', [r])).rows[0],
    history: async r => (await db.query('select * from chat_messages where room_id=$1 order by id desc limit $2', [r, HISTORY])).rows.reverse().map(row),
    add: async (r, m) => row((await db.query('insert into chat_messages(room_id,author,name,body) values($1,$2,$3,$4) returning *', [r, m.who, m.name, m.body])).rows[0])
  };
}

const store = await openStore();
const page = await readFile(new URL('./public/index.html', import.meta.url));
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path === '/health') return res.end('ok');
  if (path !== '/') { res.statusCode = 404; return res.end('Niet gevonden'); }
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache', 'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'x-robots-tag': 'noindex'
  });
  res.end(page);
});

const live = new Map(); // kamer -> verbonden sockets
const send = (ws, m) => ws.readyState === 1 && ws.send(JSON.stringify(m));
const cast = (room, m) => live.get(room)?.forEach(ws => send(ws, m));
const online = room => cast(room, { t: 'online', n: new Set([...(live.get(room) || [])].map(w => w.who)).size });
function leave(ws) {
  const set = live.get(ws.room); if (!set) return;
  set.delete(ws); if (!set.size) live.delete(ws.room); else online(ws.room);
  ws.room = null;
}

const wss = new WebSocketServer({
  server, path: '/ws', maxPayload: 16384,
  verifyClient: ({ origin, req }) => { try { return new URL(origin).host === req.headers.host; } catch { return false; } }
});

async function handle(ws, m) {
  if (m.t === 'create' || m.t === 'join') {
    const name = text(m.name, 24), key = text(m.key, 64);
    if (!name || key.length < 16) return send(ws, { t: 'error', text: 'Vul eerst je naam in.' });
    let code = text(m.code, 40).toLowerCase(), title;
    if (m.t === 'create') {
      if (ws.made++ >= 3) return send(ws, { t: 'error', text: 'Te veel kamers gemaakt. Probeer het later opnieuw.' });
      code = newCode(); title = text(m.title, 40) || 'Onze chat';
      await store.create(hash(code), title);
    } else {
      title = (await store.room(hash(code)))?.title;
      if (!title) return send(ws, { t: 'error', gone: true, text: 'Deze kamer bestaat niet. Controleer de code.' });
    }
    leave(ws);
    // Het publieke id is een hash per kamer; de sleutel van de browser blijft geheim.
    const room = hash(code);
    ws.name = name; ws.who = hash(key + room).slice(0, 12); ws.room = room;
    if (!live.has(room)) live.set(room, new Set());
    live.get(room).add(ws);
    send(ws, { t: 'joined', code, title, me: ws.who, msgs: await store.history(room) });
    online(room);
  } else if (m.t === 'say' && ws.room) {
    const body = text(m.body, 1000), room = ws.room; if (!body) return;
    const now = Date.now(); ws.times = ws.times.filter(t => now - t < 10000);
    if (ws.times.length >= 10) return send(ws, { t: 'error', back: body, text: 'Rustig aan, wacht een paar seconden.' });
    ws.times.push(now);
    cast(room, { t: 'msg', m: await store.add(room, { who: ws.who, name: ws.name, body }) });
  }
}

wss.on('connection', ws => {
  Object.assign(ws, { alive: true, made: 0, times: [], room: null });
  let queue = Promise.resolve(), waiting = 0;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => { queue = queue.then(() => leave(ws)); });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (++waiting > 30) return ws.terminate();
    queue = queue.then(() => handle(ws, m)).catch(e => {
      console.error(e.message);
      send(ws, { t: 'error', back: m.t === 'say' ? text(m.body, 1000) : undefined, text: 'Er ging iets mis. Probeer het opnieuw.' });
    }).finally(() => { waiting--; });
  });
});
setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 30000);
server.listen(PORT, () => console.log('Spookie Chat op poort ' + PORT));
