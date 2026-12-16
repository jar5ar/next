-- NEXT public backend, phase 1: real auth profiles + shared posts/comments/likes/saves/follows.
-- Run ONCE in a NEW, separate Supabase project (do not reuse the OrbitOS project):
-- Supabase Dashboard -> SQL Editor -> New query -> paste this whole file -> Run.
-- Safe to re-run: tables/indexes use IF NOT EXISTS; policies are dropped/recreated by name.
-- No secret/service-role key belongs in the browser. The publishable/anon key is public
-- only because every table below has Row Level Security enabled.

create extension if not exists pgcrypto;
create extension if not exists citext;

-- ---------------------------------------------------------------- profiles
create table if not exists public.profiles (
  id           uuid primary key references auth.users(id) on delete cascade,
  username     citext unique
               check (username is null or username::text ~ '^[a-z0-9_]{3,24}$'),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  bio          text not null default '' check (char_length(bio) <= 300),
  location     text not null default '' check (char_length(location) <= 80),
  avatar_url   text check (avatar_url is null or avatar_url ~ '^https://'),
  color        text not null default 'c1' check (color ~ '^c[1-8]$'),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

-- ---------------------------------------------------------------- posts
-- Phase 1 is public posts only. Do NOT add a "friends" audience until a real
-- friendships table + policies exist; a label alone is not privacy.
create table if not exists public.posts (
  id         uuid primary key default gen_random_uuid(),
  author_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 2000),
  image_url  text check (image_url is null or image_url ~ '^https://'),
  audience   text not null default 'public' check (audience = 'public'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists posts_feed_idx
  on public.posts (created_at desc) where deleted_at is null;
create index if not exists posts_author_idx
  on public.posts (author_id, created_at desc) where deleted_at is null;

create table if not exists public.comments (
  id         uuid primary key default gen_random_uuid(),
  post_id    uuid not null references public.posts(id) on delete cascade,
  author_id  uuid not null references public.profiles(id) on delete cascade,
  body       text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  deleted_at timestamptz
);
create index if not exists comments_post_idx
  on public.comments (post_id, created_at) where deleted_at is null;

create table if not exists public.post_likes (
  post_id    uuid not null references public.posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.post_saves (
  post_id    uuid not null references public.posts(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  followee_id uuid not null references public.profiles(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (follower_id, followee_id),
  check (follower_id <> followee_id)
);
create index if not exists follows_followee_idx on public.follows (followee_id);

-- Safety basics before opening the doors wider than a test group.
create table if not exists public.blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  post_id     uuid references public.posts(id) on delete set null,
  profile_id  uuid references public.profiles(id) on delete set null,
  reason      text not null check (char_length(btrim(reason)) between 1 and 500),
  created_at  timestamptz not null default now(),
  check (post_id is not null or profile_id is not null)
);

-- ------------------------------------------------------- profile on signup
-- Copies display_name/username from signUp() user metadata. Username collisions
-- or invalid usernames fall back to null (user can claim one later) instead of
-- failing the whole signup.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_username text;
begin
  v_name := nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), '');
  if v_name is null then
    v_name := split_part(coalesce(new.email, 'NEXT member'), '@', 1);
  end if;
  v_name := left(v_name, 60);

  v_username := lower(nullif(btrim(coalesce(new.raw_user_meta_data ->> 'username', '')), ''));
  if v_username is not null and v_username !~ '^[a-z0-9_]{3,24}$' then
    v_username := null;
  end if;

  begin
    insert into public.profiles (id, username, display_name)
    values (new.id, v_username, v_name)
    on conflict (id) do nothing;
  exception when unique_violation then
    insert into public.profiles (id, username, display_name)
    values (new.id, null, v_name)
    on conflict (id) do nothing;
  end;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();
drop trigger if exists posts_touch on public.posts;
create trigger posts_touch before update on public.posts
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- feed view
-- security_invoker: the view obeys the caller's RLS, it does not bypass it.
create or replace view public.next_feed
with (security_invoker = true) as
select
  p.id, p.author_id, p.body, p.image_url, p.audience, p.created_at,
  pr.display_name as author_name,
  pr.username     as author_username,
  pr.color        as author_color,
  pr.avatar_url   as author_avatar_url,
  (select count(*) from public.post_likes l where l.post_id = p.id) as like_count,
  (select count(*) from public.comments c
     where c.post_id = p.id and c.deleted_at is null) as comment_count,
  exists (select 1 from public.post_likes l
           where l.post_id = p.id and l.user_id = auth.uid()) as liked_by_me,
  exists (select 1 from public.post_saves s
           where s.post_id = p.id and s.user_id = auth.uid()) as saved_by_me
from public.posts p
join public.profiles pr on pr.id = p.author_id
where p.deleted_at is null;

-- ---------------------------------------------------------------- RLS
alter table public.profiles   enable row level security;
alter table public.posts      enable row level security;
alter table public.comments   enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_saves enable row level security;
alter table public.follows    enable row level security;
alter table public.blocks     enable row level security;
alter table public.reports    enable row level security;

-- Least-privilege Data API grants (new Supabase projects do not auto-expose tables).
revoke all on public.profiles, public.posts, public.comments, public.post_likes,
              public.post_saves, public.follows, public.blocks, public.reports,
              public.next_feed
  from anon, authenticated;

grant select on public.profiles, public.posts, public.comments,
                public.post_likes, public.follows, public.next_feed
  to anon, authenticated;
grant insert, update on public.profiles to authenticated;
grant insert, update, delete on public.posts, public.comments to authenticated;
grant insert, delete on public.post_likes, public.post_saves,
                       public.follows, public.blocks to authenticated;
grant select on public.post_saves, public.blocks to authenticated;
grant insert, select on public.reports to authenticated;

-- profiles: public to read, own row only to write. No delete from the client.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to anon, authenticated using (true);
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert to authenticated with check (id = (select auth.uid()));
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- posts: public read (not soft-deleted), own write.
drop policy if exists posts_select on public.posts;
create policy posts_select on public.posts
  for select to anon, authenticated using (deleted_at is null);
drop policy if exists posts_insert_own on public.posts;
create policy posts_insert_own on public.posts
  for insert to authenticated with check (author_id = (select auth.uid()));
drop policy if exists posts_update_own on public.posts;
create policy posts_update_own on public.posts
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
drop policy if exists posts_delete_own on public.posts;
create policy posts_delete_own on public.posts
  for delete to authenticated using (author_id = (select auth.uid()));

-- comments: public read, own write, only on a live post.
drop policy if exists comments_select on public.comments;
create policy comments_select on public.comments
  for select to anon, authenticated using (deleted_at is null);
drop policy if exists comments_insert_own on public.comments;
create policy comments_insert_own on public.comments
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (select 1 from public.posts p
                 where p.id = post_id and p.deleted_at is null)
  );
drop policy if exists comments_update_own on public.comments;
create policy comments_update_own on public.comments
  for update to authenticated
  using (author_id = (select auth.uid()))
  with check (author_id = (select auth.uid()));
drop policy if exists comments_delete_own on public.comments;
create policy comments_delete_own on public.comments
  for delete to authenticated using (author_id = (select auth.uid()));

-- likes: counts are public, toggling is own-row only.
drop policy if exists likes_select on public.post_likes;
create policy likes_select on public.post_likes
  for select to anon, authenticated using (true);
drop policy if exists likes_insert_own on public.post_likes;
create policy likes_insert_own on public.post_likes
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists likes_delete_own on public.post_likes;
create policy likes_delete_own on public.post_likes
  for delete to authenticated using (user_id = (select auth.uid()));

-- saves: private to the saver.
drop policy if exists saves_select_own on public.post_saves;
create policy saves_select_own on public.post_saves
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists saves_insert_own on public.post_saves;
create policy saves_insert_own on public.post_saves
  for insert to authenticated with check (user_id = (select auth.uid()));
drop policy if exists saves_delete_own on public.post_saves;
create policy saves_delete_own on public.post_saves
  for delete to authenticated using (user_id = (select auth.uid()));

-- follows: public graph, own edges only.
drop policy if exists follows_select on public.follows;
create policy follows_select on public.follows
  for select to anon, authenticated using (true);
drop policy if exists follows_insert_own on public.follows;
create policy follows_insert_own on public.follows
  for insert to authenticated with check (follower_id = (select auth.uid()));
drop policy if exists follows_delete_own on public.follows;
create policy follows_delete_own on public.follows
  for delete to authenticated using (follower_id = (select auth.uid()));

-- blocks/reports: private.
drop policy if exists blocks_select_own on public.blocks;
create policy blocks_select_own on public.blocks
  for select to authenticated using (blocker_id = (select auth.uid()));
drop policy if exists blocks_insert_own on public.blocks;
create policy blocks_insert_own on public.blocks
  for insert to authenticated with check (blocker_id = (select auth.uid()));
drop policy if exists blocks_delete_own on public.blocks;
create policy blocks_delete_own on public.blocks
  for delete to authenticated using (blocker_id = (select auth.uid()));

drop policy if exists reports_insert_own on public.reports;
create policy reports_insert_own on public.reports
  for insert to authenticated with check (reporter_id = (select auth.uid()));
drop policy if exists reports_select_own on public.reports;
create policy reports_select_own on public.reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- ------------------------------------------------- realtime (posts sync live)
-- Adds tables to the realtime publication if they are not already in it.
do $$
declare t text;
begin
  foreach t in array array['posts','comments','post_likes'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------- media bucket (phase 2 photos)
-- Public-read bucket, 5 MB/image cap to protect the 1 GB free storage.
-- Users may only write inside a folder named with their own user id:
--   next-media/<auth.uid()>/<filename>
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('next-media', 'next-media', true, 5242880,
        array['image/jpeg','image/png','image/webp','image/gif'])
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
