import pg from 'pg';
pg.types.setTypeParser(20, Number);

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL ontbreekt.'); process.exit(1); }
export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 6 });
pool.on('error', e => console.error('database', e.message));
export const q = async (sql, args) => (await pool.query(sql, args)).rows;

await pool.query(`
create table if not exists fam_users(
  id serial primary key, name text not null, pass text not null, emoji text not null default '👻',
  admin boolean not null default false, group_read bigint not null default 0, created_at timestamptz not null default now());
create unique index if not exists fam_users_name on fam_users(lower(name));
create table if not exists fam_sessions(
  id text primary key, user_id int not null references fam_users(id) on delete cascade, created_at timestamptz not null default now());
create table if not exists fam_media(
  id text primary key, owner int not null references fam_users(id) on delete cascade, mime text not null,
  data bytea not null, size int not null, created_at timestamptz not null default now());
create table if not exists fam_messages(
  id bigserial primary key, sender int not null references fam_users(id) on delete cascade,
  receiver int references fam_users(id) on delete cascade, body text not null default '', snap text,
  media_id text references fam_media(id) on delete set null, caption text not null default '', caption_y real not null default .5,
  opened_at timestamptz, created_at timestamptz not null default now());
create index if not exists fam_messages_pair on fam_messages(least(sender,receiver), greatest(sender,receiver), id desc);
create table if not exists fam_posts(
  id bigserial primary key, kind text not null, author int not null references fam_users(id) on delete cascade,
  media_id text not null references fam_media(id) on delete cascade, mime text not null, caption text not null default '',
  caption_y real not null default .5, created_at timestamptz not null default now());
create table if not exists fam_seen(post_id bigint references fam_posts(id) on delete cascade, user_id int references fam_users(id) on delete cascade, primary key(post_id,user_id));
create table if not exists fam_likes(post_id bigint references fam_posts(id) on delete cascade, user_id int references fam_users(id) on delete cascade, primary key(post_id,user_id));
alter table fam_users add column if not exists owner boolean not null default false;
update fam_users set owner=true where id=(select min(id) from fam_users where admin) and not exists(select 1 from fam_users where owner);
alter table fam_media alter column data set storage external;
alter table fam_users add column if not exists photo text references fam_media(id) on delete set null;
create table if not exists fam_groups(id serial primary key, name text not null, emoji text not null default '⭐', owner int references fam_users(id) on delete set null, created_at timestamptz not null default now());
create table if not exists fam_group_members(group_id int not null references fam_groups(id) on delete cascade, user_id int not null references fam_users(id) on delete cascade, read bigint not null default 0, joined_at timestamptz not null default now(), primary key(group_id,user_id));
alter table fam_messages add column if not exists group_id int references fam_groups(id) on delete cascade, add column if not exists audio text, add column if not exists dur real, add column if not exists sticker text;
create index if not exists fam_messages_group on fam_messages(group_id, id desc);
create table if not exists fam_stickers(id serial primary key, user_id int not null references fam_users(id) on delete cascade, media_id text not null references fam_media(id) on delete cascade);
create table if not exists fam_settings(key text primary key, value text not null);
create table if not exists fam_push(
  endpoint text primary key, session_id text not null references fam_sessions(id) on delete cascade,
  user_id int not null references fam_users(id) on delete cascade, keys jsonb not null);
`);

// Media bestaat alleen zolang een ongeopende snap of een bericht op verhaal/Spotlight ernaar verwijst.
// Zonder id: alleen media ouder dan een uur, zodat een upload die nog verstuurd wordt blijft staan.
export const purge = id => q(`delete from fam_media m where (id=$1 or ($1::text is null and created_at < now() - interval '1 hour'))
  and not exists(select 1 from fam_messages where media_id=m.id) and not exists(select 1 from fam_posts where media_id=m.id) and not exists(select 1 from fam_stickers where media_id=m.id) and not exists(select 1 from fam_users where photo=m.id) returning id`, [id ?? null]);

export async function clean() {
  await q(`delete from fam_posts where kind='story' and created_at < now() - interval '24 hours'`);
  await q(`delete from fam_messages where created_at < now() - interval '30 days'`);
  await q(`delete from fam_groups g where not exists(select 1 from fam_group_members where group_id=g.id)`);
  await q(`delete from fam_sessions where created_at < now() - interval '180 days'`);
  await purge();
}
