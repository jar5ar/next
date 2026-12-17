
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

