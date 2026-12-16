-- NEXT phase 2: every button real. Run AFTER 001 in Supabase project "next"
-- (SQL Editor -> paste whole file -> Run). Idempotent. $0 free tier.
-- Adds: messages+group chats, communities, marketplace, events+RSVP,
-- notifications (trigger-fed), business pages+ads, stories, live sessions,
-- video posts. Calls themselves are WebRTC peer-to-peer; signaling rides
-- Supabase Realtime broadcast channels (no table, no media through server).

alter table public.posts add column if not exists kind text not null default 'post'
  check (kind in ('post','video','ad','live'));
alter table public.posts add column if not exists video_url text
  check (video_url is null or video_url ~ '^https://');
alter table public.posts add column if not exists biz_name text
  check (biz_name is null or char_length(biz_name) <= 80);

-- video uploads into the existing bucket (own-folder write policy already set)
update storage.buckets set file_size_limit = 26214400,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif',
                             'video/mp4','video/webm','video/quicktime']
where id = 'next-media';

-- ------------------------------------------------------------- messages
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  title text check (title is null or char_length(title) <= 80),
  is_group boolean not null default false,
  created_by uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_at timestamptz not null default now()
);
create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists messages_convo_idx on public.messages (conversation_id, created_at);
create index if not exists convo_members_user_idx on public.conversation_members (user_id);

-- security-definer helper avoids RLS recursion on membership checks
create or replace function public.is_convo_member(p_convo uuid)
returns boolean language sql security definer set search_path = '' stable as $$
  select exists (select 1 from public.conversation_members
                 where conversation_id = p_convo and user_id = auth.uid());
$$;

-- ------------------------------------------------------------- communities
create table if not exists public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 60),
  description text not null default '' check (char_length(description) <= 300),
  privacy text not null default 'Public' check (privacy in ('Public','Private')),
  color text not null default '#2451e6',
  owner_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.group_members (
  group_id uuid not null references public.groups(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  primary key (group_id, user_id)
);

-- ------------------------------------------------------------- marketplace
create table if not exists public.listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 90),
  price numeric not null default 0 check (price >= 0),
  category text not null default 'Services',
  location text not null default '' check (char_length(location) <= 80),
  image_url text check (image_url is null or image_url ~ '^https://'),
  sold boolean not null default false,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------- events
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 2 and 90),
  starts_at timestamptz not null,
  place text not null default '' check (char_length(place) <= 120),
  created_at timestamptz not null default now()
);
create table if not exists public.event_rsvps (
  event_id uuid not null references public.events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null check (status in ('going','interested')),
  primary key (event_id, user_id)
);

-- ------------------------------------------------------------- stories / live
create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  image_url text not null check (image_url ~ '^https://'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '24 hours'
);
create table if not exists public.live_sessions (
  id uuid primary key default gen_random_uuid(),
  host_id uuid not null references public.profiles(id) on delete cascade,
  room text not null unique check (char_length(room) between 6 and 64),
  title text not null default 'Live on NEXT' check (char_length(title) <= 90),
  started_at timestamptz not null default now(),
  ended_at timestamptz
);

-- ------------------------------------------------------------- business / ads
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

-- ------------------------------------------------------------- notifications
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete cascade,
  kind text not null check (kind in ('like','comment','follow','message','live')),
  body text not null check (char_length(body) <= 300),
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifs_user_idx on public.notifications (user_id, created_at desc);

create or replace function public.notify_post_owner()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_owner uuid; v_name text;
begin
  select author_id into v_owner from public.posts
   where id = coalesce(new.post_id, null);
  if v_owner is null or v_owner = coalesce(new.user_id, new.author_id) then return new; end if;
  select display_name into v_name from public.profiles
   where id = coalesce(new.user_id, new.author_id);
  insert into public.notifications (user_id, actor_id, kind, body)
  values (v_owner, coalesce(new.user_id, new.author_id),
          case when tg_table_name = 'post_likes' then 'like' else 'comment' end,
          coalesce(v_name,'Someone') ||
            case when tg_table_name = 'post_likes' then ' liked your post.'
                 else ' commented on your post.' end);
  return new;
end $$;
drop trigger if exists trg_notify_like on public.post_likes;
create trigger trg_notify_like after insert on public.post_likes
  for each row execute function public.notify_post_owner();
drop trigger if exists trg_notify_comment on public.comments;
create trigger trg_notify_comment after insert on public.comments
  for each row execute function public.notify_post_owner();

create or replace function public.notify_follow()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  select display_name into v_name from public.profiles where id = new.follower_id;
  insert into public.notifications (user_id, actor_id, kind, body)
  values (new.followee_id, new.follower_id, 'follow',
          coalesce(v_name,'Someone') || ' started following you.');
  return new;
end $$;
drop trigger if exists trg_notify_follow on public.follows;
create trigger trg_notify_follow after insert on public.follows
  for each row execute function public.notify_follow();

create or replace function public.touch_convo()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.conversations set last_at = now() where id = new.conversation_id;
  return new;
end $$;
drop trigger if exists trg_touch_convo on public.messages;
create trigger trg_touch_convo after insert on public.messages
  for each row execute function public.touch_convo();

-- ------------------------------------------------------------- RLS
do $$ declare t text;
begin
  foreach t in array array['conversations','conversation_members','messages',
    'groups','group_members','listings','events','event_rsvps','stories',
    'live_sessions','business_pages','ads','notifications'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

grant select, insert, update on public.conversations to authenticated;
grant select, insert, update, delete on public.conversation_members to authenticated;
grant select, insert on public.messages to authenticated;
grant select on public.groups, public.group_members, public.listings,
  public.events, public.event_rsvps, public.stories, public.live_sessions,
  public.business_pages, public.ads to anon, authenticated;
grant insert, update, delete on public.groups, public.listings, public.events,
  public.business_pages, public.ads to authenticated;
grant insert, delete on public.group_members, public.event_rsvps to authenticated;
grant insert, delete on public.stories to authenticated;
grant insert, update on public.live_sessions to authenticated;
grant select, update on public.notifications to authenticated;

-- conversations: members only. Creator adds members (incl. self).
drop policy if exists convo_select on public.conversations;
create policy convo_select on public.conversations for select to authenticated
  using (public.is_convo_member(id) or created_by = (select auth.uid()));
drop policy if exists convo_insert on public.conversations;
create policy convo_insert on public.conversations for insert to authenticated
  with check (created_by = (select auth.uid()));
drop policy if exists convo_update on public.conversations;
create policy convo_update on public.conversations for update to authenticated
  using (public.is_convo_member(id));
drop policy if exists cm_select on public.conversation_members;
create policy cm_select on public.conversation_members for select to authenticated
  using (user_id = (select auth.uid()) or public.is_convo_member(conversation_id));
drop policy if exists cm_insert on public.conversation_members;
create policy cm_insert on public.conversation_members for insert to authenticated
  with check (exists (select 1 from public.conversations c
                      where c.id = conversation_id and c.created_by = (select auth.uid()))
              or public.is_convo_member(conversation_id));
drop policy if exists cm_update on public.conversation_members;
create policy cm_update on public.conversation_members for update to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists cm_delete on public.conversation_members;
create policy cm_delete on public.conversation_members for delete to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists msg_select on public.messages;
create policy msg_select on public.messages for select to authenticated
  using (public.is_convo_member(conversation_id));
drop policy if exists msg_insert on public.messages;
create policy msg_insert on public.messages for insert to authenticated
  with check (sender_id = (select auth.uid())
              and public.is_convo_member(conversation_id));

-- public-read / own-write tables
drop policy if exists groups_select on public.groups;
create policy groups_select on public.groups for select to anon, authenticated using (true);
drop policy if exists groups_write on public.groups;
create policy groups_write on public.groups for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists groups_update on public.groups;
create policy groups_update on public.groups for update to authenticated
  using (owner_id = (select auth.uid()));
drop policy if exists groups_delete on public.groups;
create policy groups_delete on public.groups for delete to authenticated
  using (owner_id = (select auth.uid()));
drop policy if exists gm_select on public.group_members;
create policy gm_select on public.group_members for select to anon, authenticated using (true);
drop policy if exists gm_insert on public.group_members;
create policy gm_insert on public.group_members for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists gm_delete on public.group_members;
create policy gm_delete on public.group_members for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists listings_select on public.listings;
create policy listings_select on public.listings for select to anon, authenticated using (true);
drop policy if exists listings_insert on public.listings;
create policy listings_insert on public.listings for insert to authenticated
  with check (seller_id = (select auth.uid()));
drop policy if exists listings_update on public.listings;
create policy listings_update on public.listings for update to authenticated
  using (seller_id = (select auth.uid()));
drop policy if exists listings_delete on public.listings;
create policy listings_delete on public.listings for delete to authenticated
  using (seller_id = (select auth.uid()));

drop policy if exists events_select on public.events;
create policy events_select on public.events for select to anon, authenticated using (true);
drop policy if exists events_insert on public.events;
create policy events_insert on public.events for insert to authenticated
  with check (host_id = (select auth.uid()));
drop policy if exists events_update on public.events;
create policy events_update on public.events for update to authenticated
  using (host_id = (select auth.uid()));
drop policy if exists events_delete on public.events;
create policy events_delete on public.events for delete to authenticated
  using (host_id = (select auth.uid()));
drop policy if exists rsvp_select on public.event_rsvps;
create policy rsvp_select on public.event_rsvps for select to anon, authenticated using (true);
drop policy if exists rsvp_insert on public.event_rsvps;
create policy rsvp_insert on public.event_rsvps for insert to authenticated
  with check (user_id = (select auth.uid()));
drop policy if exists rsvp_delete on public.event_rsvps;
create policy rsvp_delete on public.event_rsvps for delete to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists stories_select on public.stories;
create policy stories_select on public.stories for select to anon, authenticated
  using (expires_at > now());
drop policy if exists stories_insert on public.stories;
create policy stories_insert on public.stories for insert to authenticated
  with check (author_id = (select auth.uid()));
drop policy if exists stories_delete on public.stories;
create policy stories_delete on public.stories for delete to authenticated
  using (author_id = (select auth.uid()));

drop policy if exists live_select on public.live_sessions;
create policy live_select on public.live_sessions for select to anon, authenticated using (true);
drop policy if exists live_insert on public.live_sessions;
create policy live_insert on public.live_sessions for insert to authenticated
  with check (host_id = (select auth.uid()));
drop policy if exists live_update on public.live_sessions;
create policy live_update on public.live_sessions for update to authenticated
  using (host_id = (select auth.uid()));

drop policy if exists biz_select on public.business_pages;
create policy biz_select on public.business_pages for select to anon, authenticated using (true);
drop policy if exists biz_insert on public.business_pages;
create policy biz_insert on public.business_pages for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists biz_update on public.business_pages;
create policy biz_update on public.business_pages for update to authenticated
  using (owner_id = (select auth.uid()));
drop policy if exists biz_delete on public.business_pages;
create policy biz_delete on public.business_pages for delete to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists ads_select on public.ads;
create policy ads_select on public.ads for select to anon, authenticated using (true);
drop policy if exists ads_insert on public.ads;
create policy ads_insert on public.ads for insert to authenticated
  with check (owner_id = (select auth.uid()));
drop policy if exists ads_update on public.ads;
create policy ads_update on public.ads for update to authenticated
  using (owner_id = (select auth.uid()));
create or replace function public.increment_ad_click(p_ad uuid)
returns void language sql security definer set search_path = '' as $$
  update public.ads set clicks = clicks + 1 where id = p_ad and active;
$$;
revoke all on function public.increment_ad_click(uuid) from public;
grant execute on function public.increment_ad_click(uuid) to authenticated;
drop policy if exists ads_delete on public.ads;
create policy ads_delete on public.ads for delete to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists notif_select on public.notifications;
create policy notif_select on public.notifications for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists notif_update on public.notifications;
create policy notif_update on public.notifications for update to authenticated
  using (user_id = (select auth.uid()));

-- ------------------------------------------------------------- realtime
do $$ declare t text;
begin
  foreach t in array array['messages','notifications','live_sessions','stories'] loop
    if not exists (select 1 from pg_publication_tables
                   where pubname='supabase_realtime' and schemaname='public'
                     and tablename=t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
