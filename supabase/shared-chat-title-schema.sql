create table public.chat_shared_titles (
 chat_id text primary key check(char_length(chat_id) between 1 and 128),
 title text not null check(char_length(title) between 1 and 60),
 updated_at timestamptz not null default now()
);
alter table public.chat_shared_titles enable row level security;
revoke all on public.chat_shared_titles from public,anon,authenticated;
grant select,insert,update on public.chat_shared_titles to service_role;
alter table public.chat_shared_titles alter column title set default 'Stranger';
alter table public.chat_shared_titles add column avatar_id uuid,
 add column visitor_seen bigint not null default 0,
 add column visitor_seen_id text not null default '',
 add column admin_seen bigint not null default 0,
 add column admin_seen_id text not null default '',
 add column visitor_typing_until bigint not null default 0,
 add column admin_typing_until bigint not null default 0;
create function public.update_chat_presence(p_chat text,p_owner boolean,p_seen bigint,p_id text,p_typing bigint)
returns void language plpgsql security invoker set search_path='' as $$
begin
 insert into public.chat_shared_titles(chat_id) values(p_chat) on conflict(chat_id) do nothing;
 if p_owner then
  update public.chat_shared_titles set
   admin_seen_id=case when (p_seen,p_id)>(admin_seen,admin_seen_id) then p_id else admin_seen_id end,
   admin_seen=greatest(admin_seen,p_seen),
   admin_typing_until=case when p_typing<0 then admin_typing_until else p_typing end where chat_id=p_chat;
 else
  update public.chat_shared_titles set
   visitor_seen_id=case when (p_seen,p_id)>(visitor_seen,visitor_seen_id) then p_id else visitor_seen_id end,
   visitor_seen=greatest(visitor_seen,p_seen),
   visitor_typing_until=case when p_typing<0 then visitor_typing_until else p_typing end where chat_id=p_chat;
 end if;
end; $$;
revoke all on function public.update_chat_presence(text,boolean,bigint,text,bigint) from public,anon,authenticated;
grant execute on function public.update_chat_presence(text,boolean,bigint,text,bigint) to service_role;