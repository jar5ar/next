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
