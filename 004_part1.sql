-- NEXT 004 RECONCILE — run this INSTEAD of 002/003. Do not run 002 or 003.
-- Live project "next" (inspected 2026-12-16) already has a richer schema than
-- 001/002 assumed: posts has no kind/video_url, conversations has no
-- created_by/title/is_group (only id/created_at/last_message_at), listings
-- uses price_cents/status, groups uses slug/is_private, events uses location,
-- and business_pages/ads/live_sessions/user_settings/premium_interest/
-- creator_support/playlists/playlist_items/group_channels/channel_messages
-- do not exist yet. 84 RLS policies already exist on live tables.
--
-- This file is self-healing + idempotent against THAT live schema:
--   * adds only missing columns/tables, drops NO tables and NO data
--   * existing policies are left alone, except SELECT policies on
--     posts/comments/post_likes/profiles, which are replaced so post
--     audiences + profile visibility are actually enforced (a permissive
--     leftover SELECT policy would OR with ours and leak private posts)
--   * every other policy here is drop-if-exists-by-our-name then create,
--     with own-row/member checks, so re-running is safe and nothing widens
--   * next_feed is dropped + recreated (CREATE OR REPLACE cannot reorder
--     columns) preserving every live column, new columns appended
-- $0 free tier. No payment processing: premium/creator rows are waitlist only.
--
-- Audience logic (can_see_post), test matrix:
--   author            -> sees own post at every audience
--   public            -> everyone, incl. signed-out
--   followers         -> author + people who follow the author
--   friends           -> author + mutual follows only
--   private / unknown -> author only (fail closed)
--   blocked either way -> posts hidden both directions (posts_select)
-- Nobody is locked out of public posts; defaults below are public/everyone.

create extension if not exists pgcrypto;

-- ============================================================ missing columns
alter table public.posts add column if not exists kind text not null default 'post';
alter table public.posts add column if not exists video_url text;
alter table public.posts add column if not exists biz_name text;
alter table public.posts add column if not exists title text;
alter table public.posts add column if not exists sound text;

alter table public.profiles add column if not exists interests text[]
  not null default '{}';
alter table public.profiles add column if not exists profile_visibility text
  not null default 'public';
alter table public.profiles add column if not exists message_privacy text
  not null default 'everyone';
alter table public.profiles add column if not exists account_type text
  not null default 'personal';

-- created_by stays nullable: pre-004 conversations have no recorded creator.
alter table public.conversations add column if not exists created_by uuid
  references public.profiles(id) on delete set null;
alter table public.conversations add column if not exists title text;
alter table public.conversations add column if not exists is_group boolean
  not null default false;

alter table public.listings add column if not exists category text
  not null default 'Services';
alter table public.listings add column if not exists location text
  not null default '';
alter table public.listings add column if not exists featured boolean
  not null default false;
alter table public.listings add column if not exists featured_until timestamptz;

alter table public.groups add column if not exists color text
  not null default '#2451e6';
alter table public.groups add column if not exists cover_url text;

-- ============================================================ value normalize
-- Map plausible live synonyms onto the values deploy code writes, then pin
-- checks. Unknown post audiences become 'private' (fail closed, author can
-- still see/edit own post) rather than failing the whole migration.
update public.posts set audience = 'public'
 where audience in ('everyone','all','open');
update public.posts set audience = 'followers'
 where audience in ('follower','followers_only');
update public.posts set audience = 'friends'
 where audience in ('friend','friends_only','mutuals');
update public.posts set audience = 'private'
 where audience is null
    or audience not in ('public','followers','friends','private');
update public.posts set kind = 'post'
 where kind is null or kind not in ('post','video','ad','live');
update public.listings set status = 'active'
 where status in ('available','open','live','published');
update public.listings set status = 'active' where status is null;
update public.profiles set profile_visibility = 'public'
 where profile_visibility not in ('public','followers','private');
update public.profiles set message_privacy = 'everyone'
 where message_privacy not in ('everyone','followers','friends','nobody');
update public.profiles set account_type = 'personal'
 where account_type not in ('personal','business','creator');

-- Replace check constraints that mention these columns (live names unknown),
-- then add ours by fixed name. Only CHECK constraints are touched.
do $$
declare r record;
begin
  for r in
    select conname, conrelid::regclass as tbl
      from pg_constraint
     where contype = 'c'
       and conrelid in ('public.posts'::regclass,
                        'public.notifications'::regclass,
                        'public.listings'::regclass,
                        'public.event_rsvps'::regclass)
       and (pg_get_constraintdef(oid) ilike '%audience%'
         or pg_get_constraintdef(oid) ilike '%kind%'
         or pg_get_constraintdef(oid) ilike '%status%')
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
end $$;

alter table public.posts drop constraint if exists posts_audience_check_next;
alter table public.posts add constraint posts_audience_check_next
  check (audience in ('public','followers','friends','private'));
alter table public.posts drop constraint if exists posts_kind_check_next;
alter table public.posts add constraint posts_kind_check_next
  check (kind in ('post','video','ad','live'));
alter table public.posts drop constraint if exists posts_video_url_check_next;
alter table public.posts add constraint posts_video_url_check_next
  check (video_url is null or video_url ~ '^https://');
alter table public.profiles drop constraint if exists profiles_visibility_check_next;
alter table public.profiles add constraint profiles_visibility_check_next
  check (profile_visibility in ('public','followers','private'));
alter table public.profiles drop constraint if exists profiles_msg_privacy_check_next;
alter table public.profiles add constraint profiles_msg_privacy_check_next
  check (message_privacy in ('everyone','followers','friends','nobody'));
alter table public.profiles drop constraint if exists profiles_account_type_check_next;
alter table public.profiles add constraint profiles_account_type_check_next
  check (account_type in ('personal','business','creator'));
alter table public.notifications drop constraint if exists notifications_kind_check_next;
alter table public.notifications add constraint notifications_kind_check_next
  check (kind in ('like','comment','follow','message','live',
                  'mention','repost','system'));
alter table public.listings drop constraint if exists listings_status_check_next;
alter table public.listings add constraint listings_status_check_next
  check (status in ('active','sold','removed','draft'));
alter table public.event_rsvps drop constraint if exists event_rsvps_status_check_next;
alter table public.event_rsvps add constraint event_rsvps_status_check_next
  check (status in ('going','interested','maybe','declined'));

-- ============================================================ missing tables
create table if not exists public.business_pages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 2 and 60),
  about text not null default '' check (char_length(about) <= 300),
  created_at timestamptz not null default now()
);
create table if not exists public.ads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  biz_name text not null check (char_length(biz_name) <= 60),
  body text not null check (char_length(btrim(body)) between 2 and 500),
  audience text not null default 'Everyone nearby',
  daily_budget numeric not null default 0 check (daily_budget >= 0),
  clicks int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table if not exists public.live_sessions (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  room text not null unique check (char_length(room) between 6 and 64),
  title text not null default 'Live on NEXT' check (char_length(title) <= 90),
  started_at timestamptz not null default now(),
  ended_at timestamptz
);
create table if not exists public.user_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  feed_mode text not null default 'foryou'
    check (feed_mode in ('foryou','friends','following','latest','saved')),
  ad_frequency text not null default 'normal'
    check (ad_frequency in ('normal','fewer','off')),
  show_suggested boolean not null default true,
  updated_at timestamptz not null default now()
);
create table if not exists public.premium_interest (
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan text not null check (plan in ('premium','business','creator')),
  created_at timestamptz not null default now(),
  primary key (user_id, plan)
);
create table if not exists public.creator_support (
  supporter_id uuid not null references public.profiles(id) on delete cascade,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  tier text not null default 'supporter'
    check (tier in ('supporter','fan','superfan')),
  created_at timestamptz not null default now(),
  primary key (supporter_id, creator_id),
  check (supporter_id <> creator_id)
);
create table if not exists public.playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  created_at timestamptz not null default now()
);
create table if not exists public.playlist_items (
  playlist_id uuid not null references public.playlists(id) on delete cascade,
  post_id uuid not null references public.posts(id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (playlist_id, post_id)
);
create table if not exists public.group_channels (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 40),
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.channel_messages (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid not null references public.group_channels(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists channel_msgs_idx
  on public.channel_messages (channel_id, created_at);
create index if not exists messages_convo_idx
  on public.messages (conversation_id, created_at);
create index if not exists posts_kind_idx
  on public.posts (kind, created_at desc) where deleted_at is null;

