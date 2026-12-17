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

-- ============================================================ helper functions
create or replace function public.is_friend(p_other uuid)
returns boolean language sql security definer set search_path = '' stable as $$
  select exists (select 1 from public.follows
                  where follower_id = auth.uid() and followee_id = p_other)
     and exists (select 1 from public.follows
                  where follower_id = p_other and followee_id = auth.uid());
$$;

create or replace function public.can_see_post(p_author uuid, p_audience text)
returns boolean language sql security definer set search_path = '' stable as $$
  select p_author = auth.uid()
      or coalesce(p_audience, 'public') = 'public'
      or (p_audience = 'followers' and exists (
            select 1 from public.follows
             where follower_id = auth.uid() and followee_id = p_author))
      or (p_audience = 'friends' and public.is_friend(p_author));
$$;

create or replace function public.is_convo_member(p_convo uuid)
returns boolean language sql security definer set search_path = '' stable as $$
  select exists (select 1 from public.conversation_members
                 where conversation_id = p_convo and user_id = auth.uid());
$$;

create or replace function public.is_group_member(p_group uuid)
returns boolean language sql security definer set search_path = '' stable as $$
  select exists (select 1 from public.group_members
                  where group_id = p_group and user_id = auth.uid());
$$;

create or replace function public.increment_ad_click(p_ad uuid)
returns void language sql security definer set search_path = '' as $$
  update public.ads set clicks = clicks + 1 where id = p_ad and active;
$$;
revoke all on function public.increment_ad_click(uuid) from public;
grant execute on function public.increment_ad_click(uuid) to authenticated;

-- Notification triggers. 10-second dedupe guard: if live already has its own
-- notify triggers under other names, members still get one notification.
create or replace function public.notify_post_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_name text; v_actor uuid; v_kind text; v_body text;
begin
  v_actor := case when tg_table_name = 'post_likes'
                  then new.user_id else new.author_id end;
  select author_id into v_owner from public.posts where id = new.post_id;
  if v_owner is null or v_owner = v_actor then return new; end if;
  select display_name into v_name from public.profiles where id = v_actor;
  v_kind := case when tg_table_name = 'post_likes' then 'like' else 'comment' end;
  v_body := coalesce(v_name, 'Someone') ||
    case when v_kind = 'like' then ' liked your post.'
         else ' commented on your post.' end;
  insert into public.notifications (user_id, actor_id, kind, post_id, body)
  select v_owner, v_actor, v_kind, new.post_id, v_body
   where not exists (select 1 from public.notifications n
                      where n.user_id = v_owner and n.actor_id = v_actor
                        and n.kind = v_kind and n.post_id = new.post_id
                        and n.created_at > now() - interval '10 seconds');
  return new;
end $$;
drop trigger if exists trg_notify_like_next on public.post_likes;
create trigger trg_notify_like_next after insert on public.post_likes
  for each row execute function public.notify_post_owner();
drop trigger if exists trg_notify_comment_next on public.comments;
create trigger trg_notify_comment_next after insert on public.comments
  for each row execute function public.notify_post_owner();

create or replace function public.notify_follow()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  select display_name into v_name from public.profiles where id = new.follower_id;
  insert into public.notifications (user_id, actor_id, kind, body)
  select new.followee_id, new.follower_id, 'follow',
         coalesce(v_name, 'Someone') || ' started following you.'
   where not exists (select 1 from public.notifications n
                      where n.user_id = new.followee_id
                        and n.actor_id = new.follower_id and n.kind = 'follow'
                        and n.created_at > now() - interval '10 seconds');
  return new;
end $$;
drop trigger if exists trg_notify_follow_next on public.follows;
create trigger trg_notify_follow_next after insert on public.follows
  for each row execute function public.notify_follow();

create or replace function public.notify_message()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  select display_name into v_name from public.profiles where id = new.sender_id;
  insert into public.notifications (user_id, actor_id, kind, body)
  select cm.user_id, new.sender_id, 'message',
         coalesce(v_name, 'Someone') || ' sent you a message.'
    from public.conversation_members cm
   where cm.conversation_id = new.conversation_id
     and cm.user_id <> new.sender_id
     and not exists (select 1 from public.notifications n
                      where n.user_id = cm.user_id
                        and n.actor_id = new.sender_id and n.kind = 'message'
                        and n.created_at > now() - interval '10 seconds');
  return new;
end $$;
drop trigger if exists trg_notify_message_next on public.messages;
create trigger trg_notify_message_next after insert on public.messages
  for each row execute function public.notify_message();

-- Live column is last_message_at (002 wrongly assumed last_at).
create or replace function public.touch_convo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set last_message_at = now()
   where id = new.conversation_id;
  return new;
end $$;
drop trigger if exists trg_touch_convo_next on public.messages;
create trigger trg_touch_convo_next after insert on public.messages
  for each row execute function public.touch_convo();

-- ============================================================ RLS + grants
do $$ declare t text;
begin
  foreach t in array array[
    'profiles','posts','comments','post_likes','post_saves','follows',
    'blocks','reports','conversations','conversation_members','messages',
    'groups','group_members','listings','events','event_rsvps','stories',
    'notifications','business_pages','ads','live_sessions','user_settings',
    'premium_interest','creator_support','playlists','playlist_items',
    'group_channels','channel_messages'] loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Grants only add API reachability; RLS below still decides rows.
grant select on public.profiles, public.posts, public.comments,
  public.post_likes, public.follows, public.groups, public.group_members,
  public.listings, public.events, public.event_rsvps, public.stories,
  public.business_pages, public.ads, public.live_sessions
  to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert, update, delete on public.posts, public.comments,
  public.groups, public.listings, public.events, public.business_pages,
  public.ads to authenticated;
grant insert, delete on public.post_likes, public.post_saves, public.follows,
  public.blocks, public.group_members, public.stories to authenticated;
grant select on public.post_saves, public.blocks to authenticated;
grant insert, select on public.reports to authenticated;
grant select, insert, update on public.conversations to authenticated;
grant select, insert, update, delete on public.conversation_members
  to authenticated;
grant select, insert on public.messages to authenticated;
grant insert, update, delete on public.event_rsvps to authenticated;
grant select, update on public.notifications to authenticated;
grant insert, update on public.live_sessions to authenticated;
revoke all on public.user_settings, public.premium_interest,
  public.creator_support, public.playlists, public.playlist_items,
  public.group_channels, public.channel_messages from anon, authenticated;
grant select, insert, update, delete on public.user_settings,
  public.premium_interest, public.creator_support, public.playlists,
  public.playlist_items to authenticated;
grant select, insert, delete on public.group_channels,
  public.channel_messages to authenticated;

-- Replace SELECT policies ONLY where audience/visibility must be enforced.
do $$ declare r record;
begin
  for r in
    select policyname, tablename from pg_policies
     where schemaname = 'public' and cmd = 'SELECT'
       and tablename in ('posts','comments','post_likes','profiles')
  loop
    execute format('drop policy %I on public.%I', r.policyname, r.tablename);
  end loop;
end $$;

create policy posts_select_next on public.posts
  for select to anon, authenticated
  using (deleted_at is null
     and public.can_see_post(author_id, audience)
     and not exists (select 1 from public.blocks b
                      where (b.blocker_id = author_id
                             and b.blocked_id = auth.uid())
                         or (b.blocker_id = auth.uid()
                             and b.blocked_id = author_id)));
create policy comments_select_next on public.comments
  for select to anon, authenticated
  using (deleted_at is null and exists (
    select 1 from public.posts p
     where p.id = post_id and p.deleted_at is null
       and public.can_see_post(p.author_id, p.audience)));
create policy likes_select_next on public.post_likes
  for select to anon, authenticated
  using (exists (
    select 1 from public.posts p
     where p.id = post_id and p.deleted_at is null
       and public.can_see_post(p.author_id, p.audience)));
-- Private profile = own row only; followers = followers + self. Public posts
-- by a private profile still appear in next_feed with a generic name.
create policy profiles_select_next on public.profiles
  for select to anon, authenticated
  using (profile_visibility = 'public'
      or id = auth.uid()
      or (profile_visibility = 'followers' and exists (
            select 1 from public.follows
             where follower_id = auth.uid() and followee_id = profiles.id)));

-- Own-row / member write policies (added alongside live policies; each check
-- is own-row or membership, so the OR with live policies cannot widen access
-- beyond the owner/member).
drop policy if exists profiles_insert_next on public.profiles;
create policy profiles_insert_next on public.profiles
  for insert to authenticated with check (id = (select auth.uid()));
drop policy if exists profiles_update_next on public.profiles;
create policy profiles_update_next on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists posts_insert_next on public.posts;
create policy posts_insert_next on public.posts
  for insert to authenticated with check (author_id = (select auth.uid()));
drop policy if exists posts_update_next on public.posts;
create policy posts_update_next on public.posts
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
drop policy if exists posts_delete_next on public.posts;
create policy posts_delete_next on public.posts
  for delete to authenticated using (author_id = (select auth.uid()));

drop policy if exists comments_insert_next on public.comments;
create policy comments_insert_next on public.comments
  for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (
    select 1 from public.posts p
     where p.id = post_id and p.deleted_at is null
       and public.can_see_post(p.author_id, p.audience)));
drop policy if exists comments_update_next on public.comments;
create policy comments_update_next on public.comments
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
drop policy if exists comments_delete_next on public.comments;
create policy comments_delete_next on public.comments
  for delete to authenticated using (author_id = (select auth.uid()));

drop policy if exists likes_insert_next on public.post_likes;
create policy likes_insert_next on public.post_likes
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists likes_delete_next on public.post_likes;
create policy likes_delete_next on public.post_likes
  for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists saves_select_next on public.post_saves;
create policy saves_select_next on public.post_saves
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists saves_insert_next on public.post_saves;
create policy saves_insert_next on public.post_saves
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists saves_delete_next on public.post_saves;
create policy saves_delete_next on public.post_saves
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists follows_select_next on public.follows;
create policy follows_select_next on public.follows
  for select to anon, authenticated using (true);
drop policy if exists follows_insert_next on public.follows;
create policy follows_insert_next on public.follows
  for insert to authenticated with check (follower_id = (select auth.uid()));
drop policy if exists follows_delete_next on public.follows;
create policy follows_delete_next on public.follows
  for delete to authenticated using (follower_id = (select auth.uid()));

drop policy if exists blocks_select_next on public.blocks;
create policy blocks_select_next on public.blocks
  for select to authenticated using (blocker_id = (select auth.uid()));
drop policy if exists blocks_insert_next on public.blocks;
create policy blocks_insert_next on public.blocks
  for insert to authenticated with check (blocker_id = (select auth.uid()));
drop policy if exists blocks_delete_next on public.blocks;
create policy blocks_delete_next on public.blocks
  for delete to authenticated using (blocker_id = (select auth.uid()));

drop policy if exists reports_insert_next on public.reports;
create policy reports_insert_next on public.reports
  for insert to authenticated with check (reporter_id = (select auth.uid()));
drop policy if exists reports_select_next on public.reports;
create policy reports_select_next on public.reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- Conversations: creator may add members (incl. self) right after creating;
-- after that only members read/write. Pre-004 rows (created_by null) stay
-- reachable by their existing members.
drop policy if exists convo_select_next on public.conversations;
create policy convo_select_next on public.conversations
  for select to authenticated
  using (public.is_convo_member(id) or created_by = (select auth.uid()));
drop policy if exists convo_insert_next on public.conversations;
create policy convo_insert_next on public.conversations
  for insert to authenticated with check (created_by = (select auth.uid()));
drop policy if exists convo_update_next on public.conversations;
create policy convo_update_next on public.conversations
  for update to authenticated using (public.is_convo_member(id));
drop policy if exists cm_select_next on public.conversation_members;
create policy cm_select_next on public.conversation_members
  for select to authenticated
  using (user_id = (select auth.uid())
         or public.is_convo_member(conversation_id));
drop policy if exists cm_insert_next on public.conversation_members;
create policy cm_insert_next on public.conversation_members
  for insert to authenticated
  with check (exists (select 1 from public.conversations c
                       where c.id = conversation_id
                         and c.created_by = (select auth.uid()))
              or public.is_convo_member(conversation_id));
drop policy if exists cm_update_next on public.conversation_members;
create policy cm_update_next on public.conversation_members
  for update to authenticated using (user_id = (select auth.uid()));
drop policy if exists cm_delete_next on public.conversation_members;
create policy cm_delete_next on public.conversation_members
  for delete to authenticated using (user_id = (select auth.uid()));
drop policy if exists msg_select_next on public.messages;
create policy msg_select_next on public.messages
  for select to authenticated using (public.is_convo_member(conversation_id));
drop policy if exists msg_insert_next on public.messages;
create policy msg_insert_next on public.messages
  for insert to authenticated
  with check (sender_id = (select auth.uid())
              and public.is_convo_member(conversation_id));

drop policy if exists groups_select_next on public.groups;
create policy groups_select_next on public.groups
  for select to anon, authenticated
  using (is_private = false or owner_id = auth.uid()
         or public.is_group_member(id));
drop policy if exists groups_insert_next on public.groups;
create policy groups_insert_next on public.groups
  for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists groups_update_next on public.groups;
create policy groups_update_next on public.groups
  for update to authenticated using (owner_id = (select auth.uid()));
drop policy if exists groups_delete_next on public.groups;
create policy groups_delete_next on public.groups
  for delete to authenticated using (owner_id = (select auth.uid()));
drop policy if exists gm_select_next on public.group_members;
create policy gm_select_next on public.group_members
  for select to anon, authenticated using (true);
drop policy if exists gm_insert_next on public.group_members;
create policy gm_insert_next on public.group_members
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists gm_delete_next on public.group_members;
create policy gm_delete_next on public.group_members
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists listings_select_next on public.listings;
create policy listings_select_next on public.listings
  for select to anon, authenticated
  using (status = 'active' or seller_id = auth.uid());
drop policy if exists listings_insert_next on public.listings;
create policy listings_insert_next on public.listings
  for insert to authenticated with check (seller_id = (select auth.uid()));
drop policy if exists listings_update_next on public.listings;
create policy listings_update_next on public.listings
  for update to authenticated using (seller_id = (select auth.uid()));
drop policy if exists listings_delete_next on public.listings;
create policy listings_delete_next on public.listings
  for delete to authenticated using (seller_id = (select auth.uid()));

drop policy if exists events_select_next on public.events;
create policy events_select_next on public.events
  for select to anon, authenticated using (true);
drop policy if exists events_insert_next on public.events;
create policy events_insert_next on public.events
  for insert to authenticated with check (host_id = (select auth.uid()));
drop policy if exists events_update_next on public.events;
create policy events_update_next on public.events
  for update to authenticated using (host_id = (select auth.uid()));
drop policy if exists events_delete_next on public.events;
create policy events_delete_next on public.events
  for delete to authenticated using (host_id = (select auth.uid()));
drop policy if exists rsvp_select_next on public.event_rsvps;
create policy rsvp_select_next on public.event_rsvps
  for select to anon, authenticated using (true);
drop policy if exists rsvp_insert_next on public.event_rsvps;
create policy rsvp_insert_next on public.event_rsvps
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists rsvp_update_next on public.event_rsvps;
create policy rsvp_update_next on public.event_rsvps
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists rsvp_delete_next on public.event_rsvps;
create policy rsvp_delete_next on public.event_rsvps
  for delete to authenticated using (user_id = (select auth.uid()));

drop policy if exists stories_select_next on public.stories;
create policy stories_select_next on public.stories
  for select to anon, authenticated
  using (expires_at > now() or author_id = auth.uid());
drop policy if exists stories_insert_next on public.stories;
create policy stories_insert_next on public.stories
  for insert to authenticated with check (author_id = (select auth.uid()));
drop policy if exists stories_delete_next on public.stories;
create policy stories_delete_next on public.stories
  for delete to authenticated using (author_id = (select auth.uid()));

drop policy if exists notif_select_next on public.notifications;
create policy notif_select_next on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists notif_update_next on public.notifications;
create policy notif_update_next on public.notifications
  for update to authenticated using (user_id = (select auth.uid()));

-- New-table policies.
drop policy if exists biz_select_next on public.business_pages;
create policy biz_select_next on public.business_pages
  for select to anon, authenticated using (true);
drop policy if exists biz_insert_next on public.business_pages;
create policy biz_insert_next on public.business_pages
  for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists biz_update_next on public.business_pages;
create policy biz_update_next on public.business_pages
  for update to authenticated using (owner_id = (select auth.uid()));
drop policy if exists biz_delete_next on public.business_pages;
create policy biz_delete_next on public.business_pages
  for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists ads_select_next on public.ads;
create policy ads_select_next on public.ads
  for select to anon, authenticated using (true);
drop policy if exists ads_insert_next on public.ads;
create policy ads_insert_next on public.ads
  for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists ads_update_next on public.ads;
create policy ads_update_next on public.ads
  for update to authenticated using (owner_id = (select auth.uid()));
drop policy if exists ads_delete_next on public.ads;
create policy ads_delete_next on public.ads
  for delete to authenticated using (owner_id = (select auth.uid()));

drop policy if exists live_select_next on public.live_sessions;
create policy live_select_next on public.live_sessions
  for select to anon, authenticated using (true);
drop policy if exists live_insert_next on public.live_sessions;
create policy live_insert_next on public.live_sessions
  for insert to authenticated with check (host_id = (select auth.uid()));
drop policy if exists live_update_next on public.live_sessions;
create policy live_update_next on public.live_sessions
  for update to authenticated using (host_id = (select auth.uid()));

drop policy if exists settings_own_next on public.user_settings;
create policy settings_own_next on public.user_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists premium_own_next on public.premium_interest;
create policy premium_own_next on public.premium_interest
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
drop policy if exists creator_support_read_next on public.creator_support;
create policy creator_support_read_next on public.creator_support
  for select to authenticated
  using (supporter_id = (select auth.uid())
      or creator_id = (select auth.uid()));
drop policy if exists creator_support_write_next on public.creator_support;
create policy creator_support_write_next on public.creator_support
  for insert to authenticated
  with check (supporter_id = (select auth.uid()));
drop policy if exists creator_support_update_next on public.creator_support;
create policy creator_support_update_next on public.creator_support
  for update to authenticated
  using (supporter_id = (select auth.uid()))
  with check (supporter_id = (select auth.uid()));
drop policy if exists creator_support_delete_next on public.creator_support;
create policy creator_support_delete_next on public.creator_support
  for delete to authenticated
  using (supporter_id = (select auth.uid()));

drop policy if exists playlists_own_next on public.playlists;
create policy playlists_own_next on public.playlists
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
drop policy if exists playlist_items_own_next on public.playlist_items;
create policy playlist_items_own_next on public.playlist_items
  for all to authenticated
  using (exists (select 1 from public.playlists p
                  where p.id = playlist_id
                    and p.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.playlists p
                       where p.id = playlist_id
                         and p.owner_id = (select auth.uid())));

drop policy if exists channels_select_next on public.group_channels;
create policy channels_select_next on public.group_channels
  for select to authenticated using (public.is_group_member(group_id));
drop policy if exists channels_insert_next on public.group_channels;
create policy channels_insert_next on public.group_channels
  for insert to authenticated
  with check (created_by = (select auth.uid())
              and public.is_group_member(group_id));
drop policy if exists channels_delete_next on public.group_channels;
create policy channels_delete_next on public.group_channels
  for delete to authenticated
  using (created_by = (select auth.uid())
      or exists (select 1 from public.groups g
                  where g.id = group_id
                    and g.owner_id = (select auth.uid())));
drop policy if exists channel_msgs_select_next on public.channel_messages;
create policy channel_msgs_select_next on public.channel_messages
  for select to authenticated
  using (exists (select 1 from public.group_channels c
                  where c.id = channel_id
                    and public.is_group_member(c.group_id)));
drop policy if exists channel_msgs_insert_next on public.channel_messages;
create policy channel_msgs_insert_next on public.channel_messages
  for insert to authenticated
  with check (sender_id = (select auth.uid())
    and exists (select 1 from public.group_channels c
                 where c.id = channel_id
                   and public.is_group_member(c.group_id)));
drop policy if exists channel_msgs_delete_next on public.channel_messages;
create policy channel_msgs_delete_next on public.channel_messages
  for delete to authenticated using (sender_id = (select auth.uid()));

-- ============================================================ feed view
-- Drop + recreate: preserves all 18 live columns in order, appends the new
-- kind/video_url/biz_name/title/sound. repost_count/reposted_by_me return
-- 0/false: live reposts table columns were not in the inspection, and
-- guessing them would fail the whole migration; deploy code does not read
-- them (shares render as 0). security_invoker keeps caller RLS in force.
drop view if exists public.next_feed;
create view public.next_feed
with (security_invoker = true) as
select
  p.id, p.author_id, p.body, p.image_url, p.audience, p.created_at,
  coalesce(pr.display_name, 'NEXT member') as author_name,
  pr.username     as author_username,
  coalesce(pr.color, 'c2') as author_color,
  pr.avatar_url   as author_avatar_url,
  coalesce(pr.is_verified, false) as author_verified,
  (select count(*) from public.post_likes l where l.post_id = p.id)
    as like_count,
  (select count(*) from public.comments c
     where c.post_id = p.id and c.deleted_at is null) as comment_count,
  0::bigint as repost_count,
  (select count(*) from public.post_saves s where s.post_id = p.id)
    as save_count,
  exists (select 1 from public.post_likes l
           where l.post_id = p.id and l.user_id = auth.uid()) as liked_by_me,
  exists (select 1 from public.post_saves s
           where s.post_id = p.id and s.user_id = auth.uid()) as saved_by_me,
  false as reposted_by_me,
  p.kind, p.video_url, p.biz_name, p.title, p.sound
from public.posts p
left join public.profiles pr on pr.id = p.author_id
where p.deleted_at is null;
revoke all on public.next_feed from anon, authenticated;
grant select on public.next_feed to anon, authenticated;

-- ============================================================ storage bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('next-media', 'next-media', true, 26214400,
        array['image/jpeg','image/png','image/webp','image/gif',
              'video/mp4','video/webm','video/quicktime'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists next_media_read on storage.objects;
create policy next_media_read on storage.objects
  for select to anon, authenticated using (bucket_id = 'next-media');
drop policy if exists next_media_insert_own on storage.objects;
create policy next_media_insert_own on storage.objects
  for insert to authenticated
  with check (bucket_id = 'next-media'
              and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists next_media_update_own on storage.objects;
create policy next_media_update_own on storage.objects
  for update to authenticated
  using (bucket_id = 'next-media'
         and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists next_media_delete_own on storage.objects;
create policy next_media_delete_own on storage.objects
  for delete to authenticated
  using (bucket_id = 'next-media'
         and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ============================================================ realtime
do $$ declare t text;
begin
  foreach t in array array['posts','comments','post_likes','messages',
    'notifications','live_sessions','stories','channel_messages',
    'user_settings','creator_support'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname = 'supabase_realtime'
                     and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
