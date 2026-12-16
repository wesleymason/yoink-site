-- Yoink virtual white elephant: database side.
--
-- One row per game. The browser never touches the table: it has row level security on and no
-- policies, so the site's public key can't read or write it. Changes go through the `virtual`
-- server function (index.ts, which holds the service key). The every-two-seconds "anything
-- new?" check goes through virtual_view() below, which hands out only what a player may see.

create table if not exists public.virtual_games (
  code        text primary key,
  version     integer not null default 1,
  state       jsonb not null,                       -- everything, including who brought which gift
  pub         jsonb not null,                       -- the part any player may see
  history     jsonb not null default '[]'::jsonb,   -- snapshots for Undo
  seats       jsonb not null default '[]'::jsonb,   -- [{ player, hash }]: SHA-256 of each device's secret
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

alter table public.virtual_games enable row level security;
revoke all on public.virtual_games from anon, authenticated;

create index if not exists virtual_games_updated_at on public.virtual_games (updated_at);

-- What service.js's "view" action returns, straight from the database.
create or replace function public.virtual_view(p_code text, p_token text default '', p_known integer default 0)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  g  public.virtual_games%rowtype;
  me text;
begin
  select * into g
  from public.virtual_games
  where code = upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));

  if not found then
    return jsonb_build_object('error', 'That game doesn''t exist. Check the link or code.');
  end if;

  if p_known = g.version then
    return jsonb_build_object('v', g.version);
  end if;

  if coalesce(p_token, '') <> '' then
    select s->>'player' into me
    from jsonb_array_elements(g.seats) as s
    where s->>'hash' = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
    limit 1;
  end if;

  return jsonb_build_object(
    'v', g.version,
    'game', g.pub,
    'me', me,
    'host', me is not null and me = g.state->>'host',
    'mine', (
      select x from jsonb_array_elements(g.state->'gifts') as x
      where me is not null and x->>'giver' = me
      limit 1
    )
  );
end;
$$;

revoke all on function public.virtual_view(text, text, integer) from public;
grant execute on function public.virtual_view(text, text, integer) to anon, authenticated;

-- Games are deleted 30 days after the last thing that happened in them.
create extension if not exists pg_cron;
select cron.schedule(
  'virtual-games-cleanup',
  '17 9 * * *',
  $$delete from public.virtual_games where updated_at < now() - interval '30 days'$$
);

-- A daily count of games, kept after the games themselves are deleted. Counts only: no names,
-- codes or anything a player typed. Like the games table, the site's public key can't read it.
create table if not exists public.virtual_daily (
  day         date primary key,                 -- the day the games were made, US Pacific time
  games       integer not null default 0,       -- games made that day
  started     integer not null default 0,       -- of those, how many got past the lobby
  finished    integer not null default 0,       -- of those, how many were played to the end
  players     integer not null default 0,       -- players across those games
  updated_at  timestamptz not null default now()
);

alter table public.virtual_daily enable row level security;
revoke all on public.virtual_daily from anon, authenticated;

-- Each night, count again the last 14 whole days (a game made then can still start or finish),
-- then leave older days as they stand. Games live at least 30 days, so every game made in those
-- 14 days is still there to count. It runs before the clean-up job.
select cron.schedule(
  'virtual-daily-tally',
  '7 9 * * *',
  $$insert into public.virtual_daily (day, games, started, finished, players, updated_at)
    select (created_at at time zone 'America/Los_Angeles')::date,
           count(*),
           count(*) filter (where state->>'phase' <> 'lobby'),
           count(*) filter (where state->>'phase' = 'done'),
           coalesce(sum(jsonb_array_length(state->'players')), 0),
           now()
    from public.virtual_games
    where (created_at at time zone 'America/Los_Angeles')::date > (now() at time zone 'America/Los_Angeles')::date - 14
      and state->>'name' not like '%(delete me)%'
    group by 1
    on conflict (day) do update
      set games = excluded.games, started = excluded.started, finished = excluded.finished,
          players = excluded.players, updated_at = now()$$
);

-- A limit on new games, so a script can't fill the database. Each new game leaves a row with a
-- scramble of the visitor's network address (index.ts makes it; the address itself is never
-- stored), and rows are deleted after a day. The limits are roomy on purpose: everyone in an
-- office can share one address.
create table if not exists public.virtual_creates (
  id   bigint generated always as identity primary key,
  who  text not null,
  at   timestamptz not null default now()
);
create index if not exists virtual_creates_who_at on public.virtual_creates (who, at);
create index if not exists virtual_creates_at on public.virtual_creates (at);

alter table public.virtual_creates enable row level security;
revoke all on public.virtual_creates from anon, authenticated;

-- True, and counted, when this visitor may make another game: 20 an hour and 60 a day each, and
-- 3,000 a day for everyone together.
create or replace function public.virtual_may_create(p_who text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- One at a time, so a burst of requests can't all be counted before any is written down.
  perform pg_advisory_xact_lock(hashtext('virtual_may_create'));
  if (p_who <> '' and (select count(*) from public.virtual_creates where who = p_who and at > now() - interval '1 hour') >= 20)
    or (p_who <> '' and (select count(*) from public.virtual_creates where who = p_who and at > now() - interval '1 day') >= 60)
    or (select count(*) from public.virtual_creates where at > now() - interval '1 day') >= 3000
  then
    return false;
  end if;
  insert into public.virtual_creates (who) values (p_who);
  return true;
end;
$$;

revoke all on function public.virtual_may_create(text) from public, anon, authenticated;
grant execute on function public.virtual_may_create(text) to service_role;

select cron.schedule(
  'virtual-creates-cleanup',
  '27 * * * *',
  $$delete from public.virtual_creates where at < now() - interval '1 day'$$
);
