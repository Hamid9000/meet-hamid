create table public.chat_media (
 id uuid primary key,
 chat_id text not null,
 uploader_uid text not null,
 file_name text not null,
 mime text not null,
 size_bytes integer not null check(size_bytes between 1 and 5242880),
 created_at timestamptz not null default now()
);
alter table public.chat_media enable row level security;
revoke all on public.chat_media from anon, authenticated, public;
grant select, insert, delete on public.chat_media to service_role;
create index chat_media_chat_id_idx on public.chat_media(chat_id);
create function public.reserve_chat_media(p_id uuid,p_chat text,p_uploader text,p_name text,p_mime text,p_size integer)
returns boolean language plpgsql security invoker set search_path = '' as $$
begin
 perform pg_catalog.pg_advisory_xact_lock(17341892);
 if (select coalesce(sum(size_bytes),0) from public.chat_media) + p_size > 209715200
 or (select coalesce(sum(size_bytes),0) from public.chat_media where chat_id=p_chat) + p_size > 20971520
 or (select count(*) from public.chat_media where chat_id=p_chat and created_at > now()-interval '1 minute') >= 5
 then return false; end if;
 insert into public.chat_media(id,chat_id,uploader_uid,file_name,mime,size_bytes) values(p_id,p_chat,p_uploader,p_name,p_mime,p_size);
 return true;
end; $$;
revoke all on function public.reserve_chat_media(uuid,text,text,text,text,integer) from public, anon, authenticated;
grant execute on function public.reserve_chat_media(uuid,text,text,text,text,integer) to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values('chat-media','chat-media',false,5242880,array['image/jpeg','image/png','image/webp','image/gif','application/pdf','text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','application/vnd.openxmlformats-officedocument.presentationml.presentation','audio/webm','audio/ogg','audio/mp4','audio/mpeg','audio/wav']);