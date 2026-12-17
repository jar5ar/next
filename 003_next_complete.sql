-- NEXT complete: interests, privacy, feed control, premium/creator waitlists,
-- featured listings, post audiences. Run AFTER 001 + 002 in Supabase project
-- "next" (SQL Editor -> paste whole file -> Run). Idempotent, $0 free tier.
-- No payment processing anywhere: premium/creator rows are interest/waitlist
-- only, nobody is charged. Featured listings are free while NEXT grows.

-- ------------------------------------------------------------- profiles+
alter table public.profiles add column if not exists interests text[]
  not null default '{}';
alter table public.profiles add column if not exists profile_visibility text
  not null default 'public'
  check (profile_visibility in ('public','followers','private'));
alter table public.profiles add column if not exists message_privacy text
  not null default 'everyone'
  check (message_privacy in ('everyone','followers','friends','nobody'));
alter table public.profiles add column if not exists account_type text
  not null default 'personal'
  check (account_type in ('personal','business','creator'));

-- ------------------------------------------------------------- post audience
-- 001 locked audience='public'. Widen to real audiences, enforced by RLS.
alter table public.posts drop constraint if exists posts_audience_check;
alter table public.posts add constraint posts_audience_check
  check (audience in ('public','followers','friends','private'));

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
      or p_audience = 'public'
      or (p_audience = 'followers' and exists (
            select 1 from public.follows
             where follower_id = auth.uid() and followee_id = p_author))
      or (p_audience = 'friends' and public.is_friend(p_author));
$$;

-- Blocked people do not see your posts; you do not see theirs.
drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts
  for select to anon, authenticated
  using (deleted_at is null
     and public.can_see_post(author_id, audience)
     and not exists (select 1 from public.blocks b
                      where (b.blocker_id = author_id and b.blocked_id = auth.uid())
                         or (b.blocker_id = auth.uid() and b.blocked_id = author_id)));

-- Comments/likes only on posts the reader can see.
drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments
  for select to anon, authenticated
  using (deleted_at is null and exists (
    select 1 from public.posts p
     where p.id = post_id and p.deleted_at is null
       and public.can_see_post(p.author_id, p.audience)));
drop policy if exists likes_select on public.post_likes;
create policy likes_select on public.post_likes
  for select to anon, authenticated
  using (exists (
    select 1 from public.posts p
     where p.id = post_id and p.deleted_at is null
       and public.can_see_post(p.author_id, p.audience)));

-- Profile visibility: private = own row only, followers = people who follow
-- you (and you). Public posts by a private profile still show in the feed
-- view below with a generic name (left join), never their profile details.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to anon, authenticated
  using (profile_visibility = 'public'
      or id = auth.uid()
      or (profile_visibility = 'followers' and exists (
            select 1 from public.follows
             where follower_id = auth.uid() and followee_id = profiles.id)));

-- Feed view v2: kind/video/biz/audience included, security_invoker keeps RLS.
create or replace view public.next_feed
with (security_invoker = true) as
select
  p.id, p.author_id, p.body, p.image_url, p.audience, p.created_at,
  p.kind, p.video_url, p.biz_name,
  coalesce(pr.display_name, 'NEXT member') as author_name,
  pr.username     as author_username,
  coalesce(pr.color, 'c2') as author_color,
  pr.avatar_url   as author_avatar_url,
  (select count(*) from public.post_likes l where l.post_id = p.id) as like_count,
  (select count(*) from public.comments c
     where c.post_id = p.id and c.deleted_at is null) as comment_count,
  exists (select 1 from public.post_likes l
           where l.post_id = p.id and l.user_id = auth.uid()) as liked_by_me,
  exists (select 1 from public.post_saves s
           where s.post_id = p.id and s.user_id = auth.uid()) as saved_by_me
from public.posts p
left join public.profiles pr on pr.id = p.author_id
where p.deleted_at is null;
revoke all on public.next_feed from anon, authenticated;
grant select on public.next_feed to anon, authenticated;

-- ------------------------------------------------------------- user settings
create table if not exists public.user_settings (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  feed_mode text not null default 'foryou'
    check (feed_mode in ('foryou','friends','following','latest','saved')),
  ad_frequency text not null default 'normal'
    check (ad_frequency in ('normal','fewer','off')),
  show_suggested boolean not null default true,
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------- premium / creator interest
-- Waitlist only. No card, no charge, until Jared approves real billing.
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

-- ------------------------------------------------------------- featured listings
alter table public.listings add column if not exists featured boolean
  not null default false;
alter table public.listings add column if not exists featured_until timestamptz;

-- ------------------------------------------------- message notifications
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
     and cm.user_id <> new.sender_id;
  return new;
end $$;
drop trigger if exists trg_notify_message on public.messages;
create trigger trg_notify_message after insert on public.messages
  for each row execute function public.notify_message();

-- ------------------------------------------------------------- RLS + grants
alter table public.user_settings   enable row level security;
alter table public.premium_interest enable row level security;
alter table public.creator_support  enable row level security;

revoke all on public.user_settings, public.premium_interest,
              public.creator_support from anon, authenticated;
grant select, insert, update, delete
  on public.user_settings, public.premium_interest to authenticated;
grant select, insert, update, delete
  on public.creator_support to authenticated;

drop policy if exists settings_own on public.user_settings;
create policy settings_own on public.user_settings
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists premium_own on public.premium_interest;
create policy premium_own on public.premium_interest
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Supporters manage their own row; creators can see who supports them
-- (that is the point of a supporter list). Nobody else sees either side.
drop policy if exists creator_support_read on public.creator_support;
create policy creator_support_read on public.creator_support
  for select to authenticated
  using (supporter_id = (select auth.uid())
      or creator_id = (select auth.uid()));
drop policy if exists creator_support_write on public.creator_support;
create policy creator_support_write on public.creator_support
  for insert to authenticated
  with check (supporter_id = (select auth.uid()));
drop policy if exists creator_support_update on public.creator_support;
create policy creator_support_update on public.creator_support
  for update to authenticated
  using (supporter_id = (select auth.uid()))
  with check (supporter_id = (select auth.uid()));
drop policy if exists creator_support_delete on public.creator_support;
create policy creator_support_delete on public.creator_support
  for delete to authenticated
  using (supporter_id = (select auth.uid()));

-- Realtime for the new tables (own-row RLS still applies to subscribers).
do $$ begin
  begin
    alter publication supabase_realtime add table public.user_settings;
  exception when duplicate_object then null; end;
  begin
    alter publication supabase_realtime add table public.creator_support;
  exception when duplicate_object then null; end;
end $$;

-- ------------------------------------------------- platforms-in-NEXT additions
-- NEXT Watch titles/descriptions (body = description), NEXT Clips
-- caption sound label. Users post their OWN content; nothing is copied from
-- other platforms.
alter table public.posts add column if not exists title text
  check (title is null or char_length(title) <= 120);
alter table public.posts add column if not exists sound text
  check (sound is null or char_length(sound) <= 80);

-- Playlists / save-for-later collections (NEXT Watch).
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

-- NEXT Talk channels inside communities.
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

create or replace function public.is_group_member(p_group uuid)
returns boolean language sql security definer set search_path = '' stable as $$
  select exists (select 1 from public.group_members
                  where group_id = p_group and user_id = auth.uid());
$$;

alter table public.playlists        enable row level security;
alter table public.playlist_items   enable row level security;
alter table public.group_channels   enable row level security;
alter table public.channel_messages enable row level security;

revoke all on public.playlists, public.playlist_items,
              public.group_channels, public.channel_messages
  from anon, authenticated;
grant select, insert, update, delete on public.playlists, public.playlist_items
  to authenticated;
grant select, insert, delete on public.group_channels, public.channel_messages
  to authenticated;

drop policy if exists playlists_own on public.playlists;
create policy playlists_own on public.playlists
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
drop policy if exists playlist_items_own on public.playlist_items;
create policy playlist_items_own on public.playlist_items
  for all to authenticated
  using (exists (select 1 from public.playlists p
                  where p.id = playlist_id and p.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.playlists p
                  where p.id = playlist_id and p.owner_id = (select auth.uid())));

-- Channels: members read/post; group owner or channel creator manages.
drop policy if exists channels_select on public.group_channels;
create policy channels_select on public.group_channels
  for select to authenticated using (public.is_group_member(group_id));
drop policy if exists channels_insert on public.group_channels;
create policy channels_insert on public.group_channels
  for insert to authenticated
  with check (created_by = (select auth.uid())
              and public.is_group_member(group_id));
drop policy if exists channels_delete on public.group_channels;
create policy channels_delete on public.group_channels
  for delete to authenticated
  using (created_by = (select auth.uid())
      or exists (select 1 from public.groups g
                  where g.id = group_id and g.owner_id = (select auth.uid())));
drop policy if exists channel_msgs_select on public.channel_messages;
create policy channel_msgs_select on public.channel_messages
  for select to authenticated
  using (exists (select 1 from public.group_channels c
                  where c.id = channel_id
                    and public.is_group_member(c.group_id)));
drop policy if exists channel_msgs_insert on public.channel_messages;
create policy channel_msgs_insert on public.channel_messages
  for insert to authenticated
  with check (sender_id = (select auth.uid())
    and exists (select 1 from public.group_channels c
                 where c.id = channel_id
                   and public.is_group_member(c.group_id)));
drop policy if exists channel_msgs_delete on public.channel_messages;
create policy channel_msgs_delete on public.channel_messages
  for delete to authenticated
  using (sender_id = (select auth.uid()));

do $$ begin
  begin
    alter publication supabase_realtime add table public.channel_messages;
  exception when duplicate_object then null; end;
end $$;
