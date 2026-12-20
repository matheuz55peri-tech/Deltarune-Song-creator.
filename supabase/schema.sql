create extension if not exists pgcrypto;

create table if not exists public.eco_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.eco_admins enable row level security;
revoke all on public.eco_admins from anon, authenticated;

create or replace function public.eco_is_master()
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.eco_admins a
    where a.user_id = auth.uid()
  );
$$;

revoke all on function public.eco_is_master() from public;
grant execute on function public.eco_is_master() to authenticated;

create table if not exists public.eco_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id),
  code text not null unique check (code ~ '^[A-Z0-9]{6,8}$'),
  title text not null,
  description text not null default '',
  story text not null,
  audio_path text,
  audio_name text not null default '',
  video_path text,
  video_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  check (audio_path is not null or video_path is not null)
);

alter table public.eco_sessions enable row level security;
revoke all on public.eco_sessions from anon, authenticated;

drop policy if exists "Owners read their Eco sessions" on public.eco_sessions;
create policy "Owners read their Eco sessions"
  on public.eco_sessions for select to authenticated
  using (owner_id = auth.uid() and public.eco_is_master());

drop policy if exists "Owners create Eco sessions" on public.eco_sessions;
create policy "Owners create Eco sessions"
  on public.eco_sessions for insert to authenticated
  with check (owner_id = auth.uid() and public.eco_is_master());

drop policy if exists "Owners update their Eco sessions" on public.eco_sessions;
create policy "Owners update their Eco sessions"
  on public.eco_sessions for update to authenticated
  using (owner_id = auth.uid() and public.eco_is_master())
  with check (owner_id = auth.uid() and public.eco_is_master());

grant select, insert, update on public.eco_sessions to authenticated;
grant select on public.eco_sessions to service_role;

create table if not exists public.eco_session_history (
  id bigint generated always as identity primary key,
  session_id uuid not null,
  owner_id uuid not null references auth.users(id) on delete cascade,
  snapshot jsonb not null,
  saved_at timestamptz not null default now()
);

alter table public.eco_session_history enable row level security;
revoke all on public.eco_session_history from anon, authenticated;

drop policy if exists "Owners read their Eco history" on public.eco_session_history;
create policy "Owners read their Eco history"
  on public.eco_session_history for select to authenticated
  using (owner_id = auth.uid() and public.eco_is_master());

grant select on public.eco_session_history to authenticated;

create or replace function public.eco_keep_session_history()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.eco_session_history (session_id, owner_id, snapshot)
  values (old.id, old.owner_id, to_jsonb(old));
  return new;
end;
$$;

drop trigger if exists eco_session_history_before_update on public.eco_sessions;
create trigger eco_session_history_before_update
  before update on public.eco_sessions
  for each row execute function public.eco_keep_session_history();

create or replace function public.eco_restore_last_session(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  previous jsonb;
begin
  if not public.eco_is_master() then
    raise exception 'Apenas o Mestre pode restaurar uma memória.';
  end if;

  select h.snapshot into previous
  from public.eco_session_history h
  where h.session_id = p_session_id
    and h.owner_id = auth.uid()
  order by h.saved_at desc, h.id desc
  limit 1;

  if previous is null then
    raise exception 'Esta memória ainda não possui uma versão anterior.';
  end if;

  update public.eco_sessions
  set title = previous ->> 'title',
      description = coalesce(previous ->> 'description', ''),
      story = previous ->> 'story',
      audio_path = previous ->> 'audio_path',
      audio_name = coalesce(previous ->> 'audio_name', ''),
      video_path = previous ->> 'video_path',
      video_name = coalesce(previous ->> 'video_name', ''),
      deleted_at = (previous ->> 'deleted_at')::timestamptz,
      updated_at = now()
  where id = p_session_id
    and owner_id = auth.uid();

  if not found then
    raise exception 'Esta memória não existe mais.';
  end if;
end;
$$;

revoke all on function public.eco_restore_last_session(uuid) from public;
grant execute on function public.eco_restore_last_session(uuid) to authenticated;

create table if not exists public.eco_player_library (
  user_id uuid not null references auth.users(id) on delete cascade,
  code text not null,
  title text not null,
  description text not null default '',
  audio_name text not null default '',
  video_name text not null default '',
  favorite boolean not null default false,
  folder_id text not null default 'geral',
  library_order integer not null default 999999,
  unlocked_at timestamptz not null default now(),
  primary key (user_id, code)
);

alter table public.eco_player_library enable row level security;
revoke all on public.eco_player_library from anon, authenticated;

drop policy if exists "Players manage their own Eco library" on public.eco_player_library;
create policy "Players manage their own Eco library"
  on public.eco_player_library for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.eco_player_library to authenticated;

create table if not exists public.eco_player_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  preferences jsonb not null default '{"folders":[{"id":"geral","name":"Memórias gerais"}],"board":{"nodes":{},"connections":[]}}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.eco_player_preferences enable row level security;
revoke all on public.eco_player_preferences from anon, authenticated;

drop policy if exists "Players manage their own Eco preferences" on public.eco_player_preferences;
create policy "Players manage their own Eco preferences"
  on public.eco_player_preferences for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update on public.eco_player_preferences to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('eco-media', 'eco-media', false, 262144000)
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit;

drop policy if exists "Owners upload Eco media" on storage.objects;
create policy "Owners upload Eco media"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'eco-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.eco_is_master()
  );

drop policy if exists "Owners update Eco media" on storage.objects;
create policy "Owners update Eco media"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'eco-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.eco_is_master()
  )
  with check (
    bucket_id = 'eco-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.eco_is_master()
  );

drop policy if exists "Owners and invited players read Eco media" on storage.objects;
drop policy if exists "Owners read Eco media" on storage.objects;
create policy "Owners read Eco media"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'eco-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.eco_is_master()
  );

drop policy if exists "Owners delete Eco media" on storage.objects;
create policy "Owners delete Eco media"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'eco-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and public.eco_is_master()
  );

-- After creating the Master's Auth user, add its UUID here:
-- insert into public.eco_admins (user_id)
-- select id from auth.users where email = 'master@example.com';
