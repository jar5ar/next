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
