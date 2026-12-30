import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { gzip } from 'node:zlib';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import * as webpush from 'web-push';
import { q, clean, purge } from './db.js';
import { setupGames } from './gameserver.js';

const PORT = process.env.PORT || 3000;
// Instellingen van de familie; de code uit de omgeving geldt tot de beheerder een nieuwe maakt.
const conf = { code: (process.env.FAMILY_CODE || '').toLowerCase(), open: '1', group: 'Hele familie', ...Object.fromEntries((await q('select key,value from fam_settings')).map(r => [r.key, r.value])) };
const setConf = async (k, v) => { await q('insert into fam_settings values($1,$2) on conflict(key) do update set value=$2', [k, v]); conf[k] = v; };
const MAX_FILE = 36e6, BIG = 3e6, MAX_TOTAL = 350e6;
const MIMES = ['image/jpeg', 'video/mp4', 'video/webm', 'audio/mp4', 'audio/webm'];
const kdf = promisify(scrypt), zip = promisify(gzip);
const sha = s => createHash('sha256').update(s).digest('hex');
const str = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const int = v => Number.isSafeInteger(v) ? v : 0;
class Fail extends Error { constructor(status, text) { super(text); this.status = status; } }

// ---------- wachtwoorden en sessies ----------
async function hashPass(p) { const s = randomBytes(16).toString('hex'); return s + ':' + (await kdf(p, s, 32)).toString('hex'); }
async function checkPass(p, stored) { const [s, h] = stored.split(':'); return timingSafeEqual(await kdf(p, s, 32), Buffer.from(h, 'hex')); }
const DUMMY = await hashPass(randomBytes(12).toString('hex'));
const cookie = req => /(?:^|;\s*)sid=([a-f0-9]{64})/.exec(req.headers.cookie || '')?.[1];
async function userOf(req) {
  const sid = cookie(req); if (!sid) return null;
  return (await q('select u.* from fam_sessions s join fam_users u on u.id=s.user_id where s.id=$1', [sha(sid)]))[0] || null;
}
async function login(req, res, id) {
  const sid = randomBytes(32).toString('hex');
  await q('insert into fam_sessions(id,user_id) values($1,$2)', [sha(sid), id]);
  setCookie(req, res, sid, 180 * 86400);
}
function setCookie(req, res, v, age) {
  const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
  res.setHeader('set-cookie', `sid=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure}`);
}
// Rem op raden: per sleutel een aantal pogingen per kwartier.
const tries = new Map();
setInterval(() => tries.clear(), 15 * 60e3).unref();
function brake(key, max) { const n = (tries.get(key) || 0) + 1; tries.set(key, n); if (n > max) throw new Fail(429, 'Te veel pogingen. Probeer het over een kwartier opnieuw.'); }

// ---------- live meldingen ----------
const live = new Map();
const push = (ids, m) => { const s = JSON.stringify(m); for (const id of ids) live.get(id)?.forEach(ws => ws.readyState === 1 && ws.send(s)); };
const pushAll = m => push([...live.keys()], m);

// Wie de app open voor zich heeft krijgt een melding in de app, de rest een pushmelding.
const VAPID = process.env.VAPID_PUBLIC && process.env.VAPID_PRIVATE ? { subject: process.env.RENDER_EXTERNAL_URL || 'https://example.com', publicKey: process.env.VAPID_PUBLIC, privateKey: process.env.VAPID_PRIVATE } : null;
// Alleen echte pushdiensten, zodat niemand de server naar een ander adres kan laten bellen.
const PUSH_HOST = /^(fcm\.googleapis\.com|([a-z0-9-]+\.)*push\.apple\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com)$/;
async function notify(ids, m) {
  const away = ids.filter(id => ![...(live.get(id) || [])].some(ws => ws.visible));
  push(ids.filter(id => !away.includes(id)), { t: 'note', ...m });
  if (!VAPID || !away.length) return;
  const subs = await q('select endpoint,keys from fam_push where user_id=any($1::int[])', [away]);
  await Promise.all(subs.map(s => webpush.sendNotification(s, JSON.stringify(m), { vapidDetails: VAPID, TTL: 86400, urgency: 'high', timeout: 10000 }).catch(e => {
    if (e.statusCode === 404 || e.statusCode === 410) return q('delete from fam_push where endpoint=$1', [s.endpoint]);
    console.error('push', e.statusCode || e.code || e.message);
  })));
}
const tell = (ids, m) => { notify(ids, m).catch(e => console.error('melding', e.message)); };
const everyoneBut = async id => (await q('select id from fam_users where id<>$1', [id])).map(r => r.id);

// ---------- bellen ----------
const calls = new Map(), RING_MS = 45e3;
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
if (process.env.TURN_URL) ICE.push({ urls: process.env.TURN_URL.split(','), username: process.env.TURN_USER, credential: process.env.TURN_PASS });
const callOf = id => [...calls.values()].find(c => c.joined.has(id));
// Bezet: al in gesprek, of de telefoon gaat al over.
const busy = id => [...calls.values()].some(c => c.joined.has(id) || c.ringing.has(id));
const others = (c, id) => [...c.joined].filter(i => i !== id);
const ringMsg = c => ({ t: 'call', kind: 'ring', call: c.id, from: c.from, chat: c.chat, video: c.video });
const visible = id => [...(live.get(id) || [])].some(ws => ws.visible);
const callsFor = id => [...calls.values()].filter(c => c.group && c.may.has(id)).map(c => ({ call: c.id, chat: c.chat, video: c.video, joined: [...c.joined] }));
const shareCalls = c => { if (c.group) for (const id of c.may) push([id], { t: 'calls', calls: callsFor(id) }); };
async function endCall(c, why) {
  if (!calls.delete(c.id)) return; clearInterval(c.again); clearTimeout(c.limit);
  push([...c.joined, ...c.ringing], { t: 'call', kind: 'end', call: c.id, why }); shareCalls(c);
  const s = c.answered ? Math.round((Date.now() - c.answered) / 1000) : 0, dur = s < 60 ? `${s} sec` : `${Math.round(s / 60)} min`, what = c.group ? 'groepsgesprek' : c.video ? 'videogesprek' : 'gesprek';
  const text = '📞 ' + (c.answered ? `${what[0].toUpperCase() + what.slice(1)}, ${dur}` : what === 'gesprek' ? 'Gemiste oproep' : 'Gemist ' + what), seen = !!c.answered || why === 'decline', to = [...c.may].filter(i => i !== c.from);
  await q('insert into fam_messages(sender,receiver,group_id,body,opened_at) values($1,$2,$3,$4,case when $5 then now() end)', [c.from, c.chat > 0 ? to[0] : null, c.chat < 0 ? -c.chat : null, text, seen]);
  if (c.group) push([...c.may], { t: 'chat', with: c.chat }); else { push(to, { t: 'chat', with: c.from }); push([c.from], { t: 'chat', with: to[0] }); }
  if (!seen) tell(to, { title: c.name, body: text, tag: 'call' + c.id, go: 'chat' + (c.group ? c.chat : c.from) });
}
const hang = (c, why) => endCall(c, why).catch(e => console.error('bellen', e.message));
async function quit(c, id, why) {
  if (c.ringing.delete(id)) { push([id], { t: 'call', kind: 'end', call: c.id }); if (!c.ringing.size && c.joined.size < 2) await endCall(c, 'decline'); return; }
  if (!c.joined.has(id)) return;
  if (c.joined.size <= 2) return endCall(c, c.answered ? why : 'missed');
  c.joined.delete(id); push([id], { t: 'call', kind: 'end', call: c.id }); push([...c.joined], { t: 'call', kind: 'left', call: c.id, user: id }); shareCalls(c);
}
// Wie wegvalt (app dicht, geen bereik) krijgt even de tijd om terug te komen.
function gone(id) { setTimeout(() => { const c = callOf(id); if (c && !live.has(id)) quit(c, id, 'lost').catch(e => console.error('bellen', e.message)); }, 20e3).unref(); }

// ---------- gesprekken: 0 = hele familie, positief = persoon, negatief = eigen groep ----------
async function chatOf(me, w) {
  if (!w) return { key: 0, ids: await everyoneBut(me.id), name: conf.group, group: true };
  if (w > 0) { const u = w !== me.id && (await q('select id,name from fam_users where id=$1', [w]))[0]; if (!u) throw new Fail(404, 'Deze persoon bestaat niet meer.'); return { key: w, ids: [w], name: u.name, to: w }; }
  const g = (await q('select g.* from fam_groups g join fam_group_members m on m.group_id=g.id and m.user_id=$2 where g.id=$1', [-w, me.id]))[0]; if (!g) throw new Fail(404, 'Deze groep bestaat niet meer.');
  return { key: w, ids: (await q('select user_id id from fam_group_members where group_id=$1 and user_id<>$2', [g.id, me.id])).map(r => r.id), name: g.name, gid: g.id, owner: g.owner, group: true };
}
function chatPush(me, c) { if (c.group) push([me.id, ...c.ids], { t: 'chat', with: c.key }); else { push([c.to], { t: 'chat', with: me.id }); push([me.id], { t: 'chat', with: c.to }); } }

// ---------- media ----------
const cache = new Map(); let cacheSize = 0;
function drop(id) { const m = cache.get(id); if (m) { cacheSize -= m.data.length; cache.delete(id); } }
// Grote bestanden komen niet in het geheugen, die gaan in stukjes naar buiten.
async function media(id) {
  if (cache.has(id)) return cache.get(id);
  const m = (await q('select mime,size,case when size<=$2 then data end as data from fam_media where id=$1', [id, BIG]))[0];
  if (m?.data) { cache.set(id, m); cacheSize += m.data.length; for (const k of cache.keys()) { if (cacheSize < 50e6) break; drop(k); } }
  return m;
}
let ups = 0;
function body(req, max) {
  return new Promise((ok, no) => {
    const parts = []; let n = 0;
    req.on('data', d => { n += d.length; if (n > max) { no(new Fail(413, max === MAX_FILE ? 'Je hebt nog de oude versie van Spookie. Sluit de app helemaal, open hem opnieuw en kies de video nog een keer.' : 'Dit bericht is te groot.')); req.resume(); req.removeAllListeners('data'); } else parts.push(d); });
    req.on('end', () => ok(Buffer.concat(parts))); req.on('error', no); req.on('aborted', () => no(new Fail(400, 'Afgebroken.')));
  });
}

const posts = (me, where, args = []) => q(`select p.id,p.author,p.media_id media,p.mime,p.caption,p.caption_y y,p.created_at at,
  exists(select 1 from fam_seen where post_id=p.id and user_id=$1) seen, exists(select 1 from fam_likes where post_id=p.id and user_id=$1) liked,
  (select count(*) from fam_likes where post_id=p.id) likes from fam_posts p where ${where}`, [me, ...args]);
const shape = m => ({ id: m.id, from: m.sender, to: m.group_id ? -m.group_id : m.receiver || 0, body: m.body, audio: m.audio, dur: m.dur, sticker: m.sticker, snap: m.snap, media: m.opened_at && m.snap ? null : m.media_id, opened: !!m.opened_at, caption: m.opened_at ? '' : m.caption, y: m.caption_y, at: m.created_at });
const ownOrAdmin = async (me, id) => {
  const p = (await q('select * from fam_posts where id=$1', [int(id)]))[0];
  if (!p) throw new Fail(404, 'Dit is al verwijderd.');
  if (p.author !== me.id && !me.admin) throw new Fail(403, 'Dat mag niet.');
  return p;
};
// De eigenaar kan alles; andere beheerders kunnen niet aan de eigenaar of elkaar komen.
async function target(me, id) {
  mustAdmin(me); const u = (await q('select * from fam_users where id=$1', [int(id)]))[0];
  if (!u) throw new Fail(404, 'Deze persoon bestaat niet meer.');
  if (u.id === me.id) throw new Fail(400, 'Dit kan niet bij jezelf.');
  if (u.admin && !me.owner) throw new Fail(403, 'Alleen de eigenaar kan een beheerder aanpassen.');
  return u;
}
async function rename(id, v) {
  const name = str(v, 20); if (name.length < 2) throw new Fail(400, 'Kies een naam van minstens 2 letters.');
  if ((await q('select 1 from fam_users where lower(name)=lower($1) and id<>$2', [name, id])).length) throw new Fail(409, 'Die naam is al bezet.');
  try { await q('update fam_users set name=$2 where id=$1', [id, name]); } catch (e) { throw e.code === '23505' ? new Fail(409, 'Die naam is al bezet.') : e; }
  pushAll({ t: 'state' });
}
async function erase(id) { games.removed(id); const c = callOf(id); if (c) await quit(c, id, 'lost'); await q('update fam_groups g set owner=(select user_id from fam_group_members where group_id=g.id and user_id<>$1 order by joined_at limit 1) where owner=$1', [id]); await q('delete from fam_users where id=$1', [id]); kick(id); cache.clear(); cacheSize = 0; pushAll({ t: 'state' }); pushAll({ t: 'posts' }); }
const mustAdmin = me => { if (!me.admin) throw new Fail(403, 'Alleen de beheerder kan dit.'); };

const open = {
  async register(b, req, res) {
    brake('reg', 40);
    if (conf.open !== '1') throw new Fail(403, 'Er kunnen nu geen nieuwe mensen bij. Vraag het de beheerder.');
    if (!conf.code || !timingSafeEqual(Buffer.from(sha(str(b.code, 60).toLowerCase())), Buffer.from(sha(conf.code)))) throw new Fail(403, 'De familiecode klopt niet.');
    const name = str(b.name, 20), pass = typeof b.password === 'string' ? b.password.slice(0, 200) : '';
    if (name.length < 2) throw new Fail(400, 'Kies een naam van minstens 2 letters.');
    if (pass.length < 8) throw new Fail(400, 'Kies een wachtwoord van minstens 8 tekens.');
    const u = (await q(`insert into fam_users(name,pass,emoji,admin,owner,group_read) values($1,$2,$3,not exists(select 1 from fam_users),not exists(select 1 from fam_users),(select coalesce(max(id),0) from fam_messages))
      on conflict do nothing returning id`, [name, await hashPass(pass), str(b.emoji, 12) || '👻']))[0];
    if (!u) throw new Fail(409, 'Die naam is al bezet.');
    await login(req, res, u.id); pushAll({ t: 'state' });
  },
  async login(b, req, res) {
    const name = str(b.name, 20).toLowerCase(); brake('in:' + name, 10); brake('in', 200);
    const u = (await q('select id,pass from fam_users where lower(name)=$1', [name]))[0];
    const good = await checkPass(typeof b.password === 'string' ? b.password.slice(0, 200) : '', u?.pass || DUMMY);
    if (!u || !good) throw new Fail(401, 'Naam of wachtwoord klopt niet.');
    tries.delete('in:' + name); await login(req, res, u.id);
  }
};

const api = {
  async logout(b, me, req, res) { await q('delete from fam_sessions where id=$1', [sha(cookie(req))]); setCookie(req, res, '', 0); },
  async state(b, me) {
    // Apps van voor de automatische updates sturen geen versie; zij herladen bij een 401 en halen zo de nieuwe app op.
    if (typeof b.v !== 'string') throw new Fail(401, 'Er is een nieuwe versie.');
    const [members, last, unread, group, stories, groups, stickers] = await Promise.all([
      q('select id,name,emoji,photo,admin,owner from fam_users order by lower(name)'),
      q(`select distinct on (other) * from (select *, case when group_id is not null then -group_id when receiver is null then 0 when sender=$1 then receiver else sender end other
         from fam_messages where (receiver is null and group_id is null) or sender=$1 and receiver is not null or receiver=$1 or group_id in (select group_id from fam_group_members where user_id=$1)) x order by other, id desc`, [me.id]),
      q(`select sender, count(*) n, bool_or(snap is not null) snap from fam_messages where receiver=$1 and opened_at is null group by sender`, [me.id]),
      q('select count(*) n from fam_messages where receiver is null and group_id is null and sender<>$1 and id>$2', [me.id, me.group_read]),
      posts(me.id, `p.kind='story' and p.created_at > now() - interval '24 hours' order by p.id`),
      q(`select g.id,g.name,g.emoji,g.owner,(select array_agg(user_id) from fam_group_members where group_id=g.id) members,(select count(*) from fam_messages where group_id=g.id and sender<>$1 and id>m.read) n from fam_groups g join fam_group_members m on m.group_id=g.id and m.user_id=$1 order by g.id`, [me.id]),
      q('select media_id media,user_id u from fam_stickers order by id desc')
    ]);
    return { version: VERSION, me: { id: me.id, name: me.name, emoji: me.emoji, photo: me.photo, admin: me.admin, owner: me.owner }, code: conf.open === '1' ? conf.code : '', open: conf.open === '1', group_name: conf.group, vapid: VAPID?.publicKey || null, ice: ICE, members, last: last.map(m => ({ ...shape(m), other: m.other })), unread, group: group[0].n, stories, groups, stickers, calls: callsFor(me.id) };
  },
  async chat(b, me) {
    const c = await chatOf(me, int(b.with)), w = c.key;
    const rows = await q(w > 0 ? `select * from fam_messages where least(sender,receiver)=least($1::int,$2::int) and greatest(sender,receiver)=greatest($1::int,$2::int) order by id desc limit 150`
      : w < 0 ? `select * from fam_messages where $1::int is not null and group_id=-($2::int) order by id desc limit 150` : `select * from fam_messages where receiver is null and group_id is null and $1::int is not null and $2::int=0 order by id desc limit 150`, [me.id, w]);
    if (w > 0) { if ((await q('update fam_messages set opened_at=now() where sender=$1 and receiver=$2 and snap is null and opened_at is null returning id', [w, me.id])).length) push([w], { t: 'chat', with: me.id }); }
    else if (rows[0]) await q(w ? 'update fam_group_members set read=greatest(read,$2) where user_id=$1 and group_id=$3' : 'update fam_users set group_read=greatest(group_read,$2) where id=$1 and $3::int=0', [me.id, rows[0].id, c.gid || 0]);
    return rows.reverse().map(shape);
  },
  async message(b, me) {
    brake('msg' + me.id, 600); const c = await chatOf(me, int(b.to)); let text = str(b.body, 1000), audio = null, media = null, dur = null, sticker = null, what = 'Nieuw bericht';
    if (b.audio) { const m = (await q(`select id,mime from fam_media where id=$1 and owner=$2 and mime like 'audio/%'`, [str(b.audio, 64), me.id]))[0]; if (!m) throw new Fail(400, 'Het spraakbericht is niet gelukt.'); audio = m.mime; media = m.id; dur = Math.min(600, Math.max(0, Number(b.dur) || 0)); text = ''; what = '🎤 Spraakbericht'; }
    else if (b.sticker) { sticker = str(b.sticker, 80); if (!/^s:\d{1,2}$/.test(sticker) && !(/^m:[a-f0-9]{32}$/.test(sticker) && (await q('select 1 from fam_stickers where media_id=$1', [sticker.slice(2)])).length)) throw new Fail(400, 'Deze sticker bestaat niet meer.'); text = ''; what = 'Sticker 😜'; }
    else if (!text) throw new Fail(400, 'Leeg bericht.');
    await q('insert into fam_messages(sender,receiver,group_id,body,audio,media_id,dur,sticker) values($1,$2,$3,$4,$5,$6,$7,$8)', [me.id, c.to || null, c.gid || null, text, audio, media, dur, sticker]);
    chatPush(me, c); const go = 'chat' + (c.group ? c.key : me.id); tell(c.ids, { title: c.group ? c.name : me.name, body: c.group ? `${me.name}: ${what}` : what, tag: go, go });
  },
  async snap(b, me) {
    const m = (await q(`select id,mime from fam_media where id=$1 and owner=$2 and mime not like 'audio/%'`, [str(b.media, 64), me.id]))[0];
    if (!m) throw new Fail(404, 'Upload niet gevonden. Probeer het opnieuw.');
    const cap = str(b.caption, 120), y = Math.min(.9, Math.max(.1, Number(b.y) || .5));
    const to = (await q('select id from fam_users where id=any($1::int[]) and id<>$2', [(Array.isArray(b.to) ? b.to : []).map(int).slice(0, 200), me.id])).map(r => r.id);
    const kinds = ['story', 'spotlight'].filter(k => b[k] === true);
    if (!to.length && !kinds.length) throw new Fail(400, 'Kies naar wie je dit stuurt.');
    if (to.length) await q(`insert into fam_messages(sender,receiver,snap,media_id,caption,caption_y) select $1,unnest($2::int[]),$3,$4,$5,$6`, [me.id, to, m.mime, m.id, cap, y]);
    for (const k of kinds) await q('insert into fam_posts(kind,author,media_id,mime,caption,caption_y) values($1,$2,$3,$4,$5,$6)', [k, me.id, m.id, m.mime, cap, y]);
    push(to, { t: 'chat', with: me.id }); for (const id of to) push([me.id], { t: 'chat', with: id });
    if (kinds.length) pushAll({ t: 'posts' });
    if (to.length) tell(to, { title: me.name, body: 'Nieuwe snap 👻', tag: 'chat' + me.id, go: 'chat' + me.id });
    const rest = (await everyoneBut(me.id)).filter(id => !to.includes(id)), spot = b.spotlight === true;
    if (kinds.length && rest.length) tell(rest, { title: me.name, body: spot ? 'Iets nieuws op Spotlight 🔦' : 'Nieuw verhaal 🌙', tag: (spot ? 'spot' : 'story') + me.id, go: spot ? 'spot' : 'stories' });
  },
  async open(b, me) {
    const m = (await q(`with old as (select id,media_id from fam_messages where id=$1 and receiver=$2 and snap is not null and opened_at is null for update)
      update fam_messages f set opened_at=now(), media_id=null, caption='' from old where f.id=old.id returning f.sender, old.media_id media`, [int(b.id), me.id]))[0];
    if (!m) return;
    if (m.media) { if ((await purge(m.media)).length) drop(m.media); }
    push([m.sender], { t: 'chat', with: me.id });
  },
  spotlight: (b, me) => posts(me.id, `p.kind='spotlight' and ($2::bigint=0 or p.id<$2) order by p.id desc limit 12`, [int(b.before)]),
  async like(b, me) {
    const id = int(b.id); if (!(await q('select 1 from fam_posts where id=$1', [id])).length) throw new Fail(404, 'Dit is al verwijderd.');
    if (b.on) await q('insert into fam_likes values($1,$2) on conflict do nothing', [id, me.id]); else await q('delete from fam_likes where post_id=$1 and user_id=$2', [id, me.id]);
    return (await q('select count(*) likes from fam_likes where post_id=$1', [id]))[0];
  },
  async seen(b, me) { await q('insert into fam_seen select id,$2 from fam_posts where id=$1 and author<>$2 on conflict do nothing', [int(b.id), me.id]); },
  async viewers(b, me) { await ownOrAdmin(me, b.id); return (await q('select user_id from fam_seen where post_id=$1', [int(b.id)])).map(r => r.user_id); },
  async remove(b, me) { const p = await ownOrAdmin(me, b.id); await q('delete from fam_posts where id=$1', [p.id]); if ((await purge(p.media_id)).length) drop(p.media_id); pushAll({ t: 'posts' }); },
  async ring(b, me) {
    brake('ring' + me.id, 60); const w = int(b.to), t = await chatOf(me, w);
    if (callOf(me.id)) throw new Fail(409, 'Je bent al in gesprek.');
    const back = [...calls.values()].find(c => t.group ? c.group && c.chat === w : !c.group && c.from === w && c.ringing.has(me.id)); if (back) return { call: back.id, join: true };
    if (!t.ids.length) throw new Fail(400, 'Er is nog niemand om te bellen.');
    if (!t.group && busy(w)) throw new Fail(409, `${t.name} is in gesprek.`);
    const c = { id: randomBytes(12).toString('hex'), chat: w, group: !!t.group, from: me.id, video: b.video === true, name: t.group ? t.name : me.name, may: new Set([me.id, ...t.ids]), joined: new Set([me.id]), ringing: new Set(t.ids.filter(i => !busy(i))) }; calls.set(c.id, c);
    push([...c.ringing], ringMsg(c)); shareCalls(c); const text = `${t.group ? me.name + ' belt de groep' : c.video ? 'wil met je videobellen' : 'belt je'}`;
    const alert = () => { const away = [...c.ringing].filter(i => !visible(i)); if (away.length) tell(away, { title: c.name, body: (c.video ? '🎥 ' : '📞 ') + text, tag: 'call' + c.id, go: 'call' }); };
    alert(); c.again = setInterval(alert, 12e3);
    c.limit = setTimeout(() => { clearInterval(c.again); if (c.joined.size < 2) return hang(c, 'missed'); push([...c.ringing], { t: 'call', kind: 'end', call: c.id }); c.ringing.clear(); }, RING_MS); return { call: c.id };
  },
  async signal(b, me) {
    const c = calls.get(str(b.call, 40)); if (!c || !c.may.has(me.id)) throw new Fail(404, 'Dit gesprek is al afgelopen.');
    if (b.kind === 'end') return void await quit(c, me.id, 'hangup');
    if (b.kind === 'accept') {
      if (c.joined.has(me.id)) throw new Fail(409, 'Je zit al in dit gesprek op een ander toestel.'); if (callOf(me.id)) throw new Fail(409, 'Je bent al in gesprek.'); if (c.joined.size >= 8) throw new Fail(409, 'Dit gesprek is vol (8 personen).');
      const peers = [...c.joined]; c.joined.add(me.id); c.ringing.delete(me.id); c.answered ??= Date.now(); if (!c.ringing.size) clearInterval(c.again);
      push([me.id], { t: 'call', kind: 'taken', call: c.id }); push(peers, { t: 'call', kind: 'joined', call: c.id, user: me.id }); shareCalls(c); return { peers };
    }
    if (!c.joined.has(me.id) || !['offer', 'answer', 'ice', 'cam'].includes(b.kind)) throw new Fail(400, 'Ongeldig verzoek.');
    push(b.kind === 'cam' ? others(c, me.id) : others(c, me.id).filter(i => i === int(b.to)), { t: 'call', kind: b.kind, call: c.id, user: me.id, data: b.data });
  },
  async groupsave(b, me) {
    let id = int(b.id); const name = str(b.name, 30), emoji = str(b.emoji, 12) || '⭐', want = [...new Set((Array.isArray(b.members) ? b.members : []).map(int))].slice(0, 100); if (!name) throw new Fail(400, 'Geef de groep een naam.');
    const ids = (await q('select id from fam_users where id=any($1::int[]) and id<>$2', [want, me.id])).map(r => r.id); if (!ids.length) throw new Fail(400, 'Kies minstens één persoon.');
    let old = [];
    if (id) { const g = await chatOf(me, -id); if (g.owner !== me.id) throw new Fail(403, 'Alleen de maker kan deze groep aanpassen.'); old = g.ids; await q('update fam_groups set name=$2,emoji=$3 where id=$1', [id, name, emoji]); await q('delete from fam_group_members where group_id=$1 and user_id<>$2 and not user_id=any($3::int[])', [id, me.id, ids]); for (const c of calls.values()) if (c.chat === -id) for (const x of old) if (!ids.includes(x)) { c.may.delete(x); await quit(c, x, 'hangup'); } }
    else { brake('groep' + me.id, 20); id = (await q('insert into fam_groups(name,emoji,owner) values($1,$2,$3) returning id', [name, emoji, me.id]))[0].id; }
    await q('insert into fam_group_members(group_id,user_id,read) select $1,unnest($2::int[]),(select coalesce(max(id),0) from fam_messages) on conflict do nothing', [id, [me.id, ...ids]]);
    for (const c of calls.values()) if (c.chat === -id) ids.forEach(i => c.may.add(i));
    push([me.id, ...ids, ...old], { t: 'state' }); const fresh = ids.filter(i => !old.includes(i)); if (fresh.length) tell(fresh, { title: name, body: `${me.name} heeft je toegevoegd aan een groep`, tag: 'chat-' + id, go: 'chat-' + id }); return { id };
  },
  async groupleave(b, me) {
    const g = await chatOf(me, -int(b.id)); for (const c of calls.values()) if (c.chat === g.key) { await quit(c, me.id, 'hangup'); c.may.delete(me.id); }
    if (b.all === true) { if (g.owner !== me.id) throw new Fail(403, 'Alleen de maker kan de groep verwijderen.'); for (const c of [...calls.values()]) if (c.chat === g.key) { calls.delete(c.id); clearInterval(c.again); clearTimeout(c.limit); push([...c.joined, ...c.ringing], { t: 'call', kind: 'end', call: c.id }); } await q('delete from fam_groups where id=$1', [g.gid]); }
    else { await q('delete from fam_group_members where group_id=$1 and user_id=$2', [g.gid, me.id]); if (g.owner === me.id) await q('update fam_groups set owner=(select user_id from fam_group_members where group_id=$1 order by joined_at,user_id limit 1) where id=$1', [g.gid]); if (!g.ids.length) await q('delete from fam_groups where id=$1', [g.gid]); }
    push([me.id, ...g.ids], { t: 'state' }); await purge();
  },
  async addsticker(b, me) {
    const m = (await q(`select id from fam_media where id=$1 and owner=$2 and mime='image/jpeg' and size<200000`, [str(b.media, 64), me.id]))[0]; if (!m) throw new Fail(400, 'Deze sticker lukt niet. Probeer een andere foto.');
    if ((await q('select count(*) n from fam_stickers'))[0].n >= 120) throw new Fail(400, 'Er zijn al 120 eigen stickers. Verwijder er eerst een.');
    await q('insert into fam_stickers(user_id,media_id) values($1,$2)', [me.id, m.id]); pushAll({ t: 'state' });
  },
  async delsticker(b, me) { const s = (await q('delete from fam_stickers where media_id=$1 and (user_id=$2 or $3) returning media_id', [str(b.media, 64), me.id, me.admin]))[0]; if (!s) throw new Fail(403, 'Dat mag niet.'); if ((await purge(s.media_id)).length) drop(s.media_id); pushAll({ t: 'state' }); },
  score: (b, me) => games.score(me, str(b.game, 20), int(b.score)),
  scores: () => games.scores(),
  async clearworld(b, me) { mustAdmin(me); await games.clearWorld(); },
  async subscribe(b, me, req) {
    let host = ''; try { const u = new URL(b.endpoint); if (u.protocol === 'https:' && !u.port) host = u.hostname; } catch {}
    const k = { p256dh: str(b.keys?.p256dh, 200), auth: str(b.keys?.auth, 100) };
    if (!PUSH_HOST.test(host) || b.endpoint.length > 1000 || !k.p256dh || !k.auth) throw new Fail(400, 'Meldingen werken niet in deze browser.');
    await q('insert into fam_push values($1,$2,$3,$4) on conflict(endpoint) do update set session_id=$2,user_id=$3,keys=$4', [b.endpoint, sha(cookie(req)), me.id, k]);
  },
  async unsubscribe(b, me, req) { await q('delete from fam_push where session_id=$1', [sha(cookie(req))]); },
  async profile(b, me) { await q('update fam_users set emoji=$2 where id=$1', [me.id, str(b.emoji, 12) || '👻']); pushAll({ t: 'state' }); },
  // Zonder media: foto weghalen. Een beheerder mag dat ook bij een ander.
  async photo(b, me) {
    const u = b.user && int(b.user) !== me.id ? await target(me, b.user) : me; let id = null;
    if (b.media) { if (u !== me) throw new Fail(403, 'Dat mag niet.'); id = (await q(`select id from fam_media where id=$1 and owner=$2 and mime='image/jpeg' and size<300000`, [str(b.media, 64), me.id]))[0]?.id; if (!id) throw new Fail(400, 'Deze foto lukt niet. Probeer een andere.'); }
    const old = (await q('select photo from fam_users where id=$1', [u.id]))[0]?.photo; await q('update fam_users set photo=$2 where id=$1', [u.id, id]);
    if (old && old !== id && (await purge(old)).length) drop(old); pushAll({ t: 'state' });
  },
  async password(b, me, req) {
    brake('pw' + me.id, 10);
    if (typeof b.next !== 'string' || b.next.length < 8) throw new Fail(400, 'Kies een wachtwoord van minstens 8 tekens.');
    if (!await checkPass(String(b.old || '').slice(0, 200), me.pass)) throw new Fail(400, 'Je huidige wachtwoord klopt niet.');
    await q('update fam_users set pass=$2 where id=$1', [me.id, await hashPass(b.next.slice(0, 200))]);
    await q('delete from fam_sessions where user_id=$1 and id<>$2', [me.id, sha(cookie(req))]);
  },
  async reset(b, me) {
    const u = await target(me, b.user), temp = randomBytes(5).toString('hex');
    await q('update fam_users set pass=$2 where id=$1', [u.id, await hashPass(temp)]);
    await q('delete from fam_sessions where user_id=$1', [u.id]); kick(u.id); return { temp };
  },
  async kick(b, me) { await erase((await target(me, b.user)).id); },
  rename: (b, me) => rename(me.id, b.name),
  async edituser(b, me) { await rename((await target(me, b.user)).id, b.name); },
  async setadmin(b, me) {
    if (!me.owner) throw new Fail(403, 'Alleen de eigenaar kan beheerders kiezen.');
    await q('update fam_users set admin=$2 where id=$1', [(await target(me, b.user)).id, b.on === true]); pushAll({ t: 'state' });
  },
  async leave(b, me) {
    if (me.owner) throw new Fail(400, 'De eigenaar kan het eigen account niet verwijderen.');
    brake('pw' + me.id, 10); if (!await checkPass(String(b.password || '').slice(0, 200), me.pass)) throw new Fail(400, 'Je wachtwoord klopt niet.');
    await erase(me.id);
  },
  async family(b, me) {
    mustAdmin(me);
    if (typeof b.open === 'boolean') await setConf('open', b.open ? '1' : '0');
    if (typeof b.group === 'string') { const g = str(b.group, 30); if (!g) throw new Fail(400, 'Vul een naam in.'); await setConf('group', g); }
    if (b.newcode === true) { const r = randomBytes(15), a = 'abcdefghjkmnpqrstuvwxyz23456789'; await setConf('code', [...r].map((n, i) => (i && i % 5 === 0 ? '-' : '') + a[n % a.length]).join('')); }
    pushAll({ t: 'state' });
  },
  async storage(b, me) { mustAdmin(me); return { used: +(await q('select coalesce(sum(size),0)::bigint n from fam_media'))[0].n, max: MAX_TOTAL, spots: (await q(`select count(*) n from fam_posts where kind='spotlight'`))[0].n }; },
  async unsend(b, me) {
    const m = (await q('select * from fam_messages where id=$1', [int(b.id)]))[0]; if (!m) return;
    if (m.sender !== me.id && !(me.admin && !m.receiver && !m.group_id)) throw new Fail(403, 'Dat mag niet.');
    await q('delete from fam_messages where id=$1', [m.id]); if (m.media_id && (await purge(m.media_id)).length) drop(m.media_id);
    if (m.receiver) { push([m.receiver], { t: 'chat', with: m.sender }); push([m.sender], { t: 'chat', with: m.receiver }); } else if (m.group_id) push((await q('select user_id id from fam_group_members where group_id=$1', [m.group_id])).map(r => r.id), { t: 'chat', with: -m.group_id }); else pushAll({ t: 'chat', with: 0 });
  }
};
const games = await setupGames({ q, live, push, pushAll, tell, everyoneBut });
const kick = id => live.get(id)?.forEach(ws => ws.close());

// ---------- bestanden ----------
const MP = 'node_modules/@mediapipe/tasks-vision/';
const files = {
  '/': ['public/index.html', 'text/html; charset=utf-8'], '/style.css': ['public/style.css', 'text/css'],
  '/app.js': ['public/app.js', 'text/javascript'], '/call.js': ['public/call.js', 'text/javascript'], '/games.js': ['public/games.js', 'text/javascript'], '/solo.js': ['public/solo.js', 'text/javascript'], '/world.js': ['public/world.js', 'text/javascript'], '/level.js': ['public/level.js', 'text/javascript'], '/video.js': ['public/video.js', 'text/javascript'], '/stickers.js': ['public/stickers.js', 'text/javascript'],
  '/vendor/mediabunny.mjs': ['node_modules/mediabunny/dist/bundles/mediabunny.min.mjs', 'text/javascript', 1], '/vendor/three.mjs': ['node_modules/three/build/three.module.js', 'text/javascript', 1], '/vendor/three.core.js': ['node_modules/three/build/three.core.js', 'text/javascript', 1], '/sw.js': ['public/sw.js', 'text/javascript'], '/camera.js': ['public/camera.js', 'text/javascript'],
  '/manifest.json': ['public/manifest.json', 'application/manifest+json'], '/icon.png': ['public/icon.png', 'image/png'],
  '/vendor/face.tflite': ['public/vendor/face.tflite', 'application/octet-stream', 1],
  '/vendor/vision.mjs': [MP + 'vision_bundle.mjs', 'text/javascript', 1],
  '/vendor/wasm.js': [MP + 'wasm/vision_wasm_internal.js', 'text/javascript', 1],
  '/vendor/wasm.wasm': [MP + 'wasm/vision_wasm_internal.wasm', 'application/wasm', 1]
};
const VERSION = sha((await Promise.all(['index.html', 'app.js', 'camera.js', 'call.js', 'games.js', 'solo.js', 'world.js', 'level.js', 'stickers.js', 'video.js', 'style.css'].map(f => readFile(new URL('public/' + f, import.meta.url), 'utf8')))).join()).slice(0, 12);
const loaded = new Map();
const load = path => { if (!loaded.has(path)) loaded.set(path, readFile(new URL(files[path][0], import.meta.url)).then(async raw => { if (path === '/') raw = Buffer.from(raw.toString().replace('__VERSIE__', VERSION)); const gz = await zip(raw); return { gz, tag: '"' + sha(raw).slice(0, 16) + '"' }; })); return loaded.get(path); };
const CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

async function handle(req, res) {
  const path = req.url.split('?')[0];
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
  if (path === '/health') return res.end('ok');
  if (files[path] && (req.method === 'GET' || req.method === 'HEAD')) {
    const f = await load(path);
    res.setHeader('etag', f.tag); res.setHeader('cache-control', files[path][2] ? 'public, max-age=604800' : 'no-cache');
    if (req.headers['if-none-match'] === f.tag) { res.statusCode = 304; return res.end(); }
    res.writeHead(200, { 'content-type': files[path][1], 'content-encoding': 'gzip', 'content-length': f.gz.length, 'content-security-policy': CSP, 'x-robots-tag': 'noindex', 'permissions-policy': 'camera=(self), microphone=(self), geolocation=()' });
    return res.end(req.method === 'HEAD' ? undefined : f.gz);
  }
  if (path.startsWith('/media/') && req.method === 'GET') {
    const me = await userOf(req), id = path.slice(7);
    const may = me && (await q(`select exists(select 1 from fam_posts where media_id=$1 and (kind='spotlight' or created_at > now() - interval '24 hours')) post,
      exists(select 1 from fam_messages where media_id=$1 and snap is not null and receiver=$2 and opened_at is null) snap,
      exists(select 1 from fam_stickers where media_id=$1) or exists(select 1 from fam_users where photo=$1) or exists(select 1 from fam_messages where media_id=$1 and audio is not null and (sender=$2 or receiver=$2 or receiver is null and group_id is null or group_id in (select group_id from fam_group_members where user_id=$2))) keep`, [id, me.id]))[0];
    const m = (may?.post || may?.snap || may?.keep) && await media(id);
    if (!m) throw new Fail(404, 'Niet gevonden');
    // Safari speelt video alleen af als de server stukken (Range) kan sturen.
    const size = m.size, r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    let a = 0, z = size - 1;
    if (r && (r[1] || r[2])) { if (r[1]) { a = +r[1]; if (r[2]) z = Math.min(z, +r[2]); } else a = Math.max(0, size - +r[2]); if (a > z) { res.setHeader('content-range', `bytes */${size}`); throw new Fail(416, 'Range'); } res.statusCode = 206; res.setHeader('content-range', `bytes ${a}-${z}/${size}`); }
    res.setHeader('content-type', m.mime); res.setHeader('content-length', z - a + 1); res.setHeader('accept-ranges', 'bytes');
    res.setHeader('cache-control', may.post || may.keep ? 'private, max-age=86400' : 'no-store');
    if (m.data) return res.end(m.data.subarray(a, z + 1));
    for (; a <= z && !res.destroyed; a += 1e6) {
      const part = (await q('select substring(data from $2::int for $3::int) d from fam_media where id=$1', [id, a + 1, Math.min(1e6, z - a + 1)]))[0]?.d; if (!part?.length) return res.destroy();
      if (!res.write(part) && !res.destroyed) await new Promise(ok => { const f = () => { res.off('drain', f); res.off('close', f); ok(); }; res.on('drain', f); res.on('close', f); });
    }
    return res.end();
  }
  if (path.startsWith('/api/') && req.method === 'POST') {
    let same = false; try { same = new URL(req.headers.origin).host === req.headers.host; } catch {}
    if (!same) throw new Fail(403, 'Geweigerd.');
    const name = path.slice(5);
    if (name === 'media') {
      const me = await userOf(req); if (!me) throw new Fail(401, 'Log opnieuw in.');
      brake('up' + me.id, 60);
      const mime = (req.headers['content-type'] || '').split(';')[0]; if (!MIMES.includes(mime)) throw new Fail(415, 'Dit soort bestand kan niet.');
      const big = !(+req.headers['content-length'] <= BIG); if (big && ups >= 2) throw new Fail(503, 'Er worden nu al grote video\'s verstuurd. Probeer het zo weer.'); if (big) ups++;
      if (big) console.log('grote upload', mime, req.headers['content-length'], 'versie', String(req.headers['x-versie'] || 'oud').slice(0, 20));
      try {
      const data = await body(req, MAX_FILE); if (!data.length) throw new Fail(400, 'Leeg bestand.');
      if (+(await q('select coalesce(sum(size),0)::bigint n from fam_media'))[0].n + data.length > MAX_TOTAL) throw new Fail(507, 'De opslag is vol. Verwijder eerst oude Spotlights.');
      const id = randomBytes(16).toString('hex');
      await q('insert into fam_media(id,owner,mime,data,size) values($1,$2,$3,$4,$5)', [id, me.id, mime, data, data.length]);
      return json(res, { id });
      } finally { if (big) ups--; }
    }
    let b; try { b = JSON.parse((await body(req, 60000)).toString() || '{}'); } catch (e) { throw e instanceof Fail ? e : new Fail(400, 'Ongeldig verzoek.'); }
    if (!b || typeof b !== 'object') throw new Fail(400, 'Ongeldig verzoek.');
    if (Object.hasOwn(open, name)) return json(res, await open[name](b, req, res) || {});
    if (Object.hasOwn(api, name)) { const me = await userOf(req); if (!me) throw new Fail(401, 'Log opnieuw in.'); return json(res, await api[name](b, me, req, res) ?? {}); }
  }
  throw new Fail(404, 'Niet gevonden');
}
const json = (res, v) => { res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(v)); };

const server = http.createServer((req, res) => handle(req, res).catch(e => {
  if (!e.status) console.error(req.url.split('?')[0], e);
  if (res.headersSent) return res.destroy();
  res.statusCode = e.status || 500; json(res, { error: e.status ? e.message : 'Er ging iets mis. Probeer het opnieuw.' });
}));
server.requestTimeout = 15 * 60e3;
const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });
server.on('upgrade', async (req, sock, head) => {
  sock.on('error', () => {});
  try {
    if (req.url !== '/ws' || new URL(req.headers.origin).host !== req.headers.host) return sock.destroy();
    const me = await userOf(req); if (!me) return sock.destroy();
    wss.handleUpgrade(req, sock, head, ws => {
      ws.alive = true; ws.visible = false; ws.on('message', d => { const s = String(d); if (s === '1' || s === '0') { ws.visible = s === '1'; return; } try { const m = JSON.parse(s); if (m && typeof m === 'object') games.message(ws, me, m); } catch (e) { if (!(e instanceof SyntaxError)) console.error('spel', e.message); } }); ws.on('pong', () => { ws.alive = true; }); ws.on('error', () => {});
      if (!live.has(me.id)) live.set(me.id, new Set()); live.get(me.id).add(ws);
      for (const c of calls.values()) if (c.ringing.has(me.id)) ws.send(JSON.stringify(ringMsg(c)));
      ws.on('close', () => { if (ws.play) games.closed(me.id); const s = live.get(me.id); s?.delete(ws); if (!s?.size) { live.delete(me.id); gone(me.id); } });
    });
  } catch { sock.destroy(); }
});
setInterval(() => wss.clients.forEach(ws => { if (!ws.alive) return ws.terminate(); ws.alive = false; ws.ping(); }), 30000);
const tidy = () => clean().catch(e => console.error('opschonen', e.message));
tidy(); setInterval(tidy, 3600e3);
if (!conf.code) console.warn('Geen FAMILY_CODE: niemand kan een account maken.');
server.listen(PORT, () => console.log('Spookie op poort ' + PORT));
