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

