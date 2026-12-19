create table public.chat_owner_aliases (
 chat_id text primary key check(char_length(chat_id) between 1 and 128),
 nickname text not null check(char_length(nickname) between 1 and 60),
 updated_at timestamptz not null default now()
);
alter table public.chat_owner_aliases enable row level security;
revoke all on public.chat_owner_aliases from anon,authenticated,public;
grant select,insert,update,delete on public.chat_owner_aliases to service_role;