-- 모눈 노트 백업·동기화. 이 앱 전용이며 다른 앱의 표와 규칙은 건드리지 않는다.
-- 노트의 이름과 쪽 순서는 표에, 쪽의 내용은 압축해서 비공개 버킷에 <사용자>/<노트>/<이름> 으로 둔다.

create schema if not exists monun_private;
revoke all on schema monun_private from public, anon;
grant usage on schema monun_private to authenticated;

create table if not exists public.monun_notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id text not null check (id ~ '^[~A-Za-z0-9_-]{1,80}$'),
  meta jsonb not null default '{}',   -- 이름, 폴더, 즐겨찾기, 휴지통, 쪽 순서
  pages jsonb not null default '{}',  -- 쪽 id → 버킷 안의 파일 이름
  deleted boolean not null default false,
  ver bigint not null default 1,      -- 고칠 때마다 1 씩 오른다. 읽은 판과 다르면 고치지 못한다
  changed timestamptz not null default now(),
  primary key (user_id, id),
  check (octet_length(meta::text) < 200000 and octet_length(pages::text) < 200000)
);
alter table public.monun_notes enable row level security;
revoke all on public.monun_notes from public, anon, authenticated;
grant select, insert, update, delete on public.monun_notes to authenticated;

drop policy if exists monun_notes_own on public.monun_notes;
create policy monun_notes_own on public.monun_notes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 판 번호와 시각은 서버가 정한다. 한 사람이 표를 끝없이 채우지 못하게 20MB 로 묶는다
create or replace function monun_private.stamp() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if new.user_id is distinct from old.user_id or new.id is distinct from old.id then raise exception 'monun: key is fixed'; end if;
    new.ver := old.ver + 1;
  else
    new.ver := 1;
  end if;
  new.changed := now();
  if (select coalesce(sum(pg_column_size(n.meta) + pg_column_size(n.pages) + 100), 0) from public.monun_notes n where n.user_id = new.user_id) > 20000000 then
    raise exception 'monun: full' using errcode = '53100';
  end if;
  return new;
end $$;
revoke all on function monun_private.stamp() from public, anon, authenticated;
drop trigger if exists monun_stamp on public.monun_notes;
create trigger monun_stamp before insert or update on public.monun_notes for each row execute function monun_private.stamp();

-- 쪽 내용을 담는 비공개 버킷. 한 파일은 10MB 까지
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('monun', 'monun', false, 10485760, array['application/gzip'])
on conflict (id) do nothing;

-- 한 사람은 200MB, 모두 합쳐 600MB. 같은 프로젝트의 다른 앱이 쓸 자리를 남긴다
create or replace function monun_private.room() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(sum((o.metadata ->> 'size')::bigint) filter (where split_part(o.name, '/', 1) = (select auth.uid())::text), 0) < 200000000
     and coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 600000000
  from storage.objects o where o.bucket_id = 'monun'
$$;
revoke all on function monun_private.room() from public, anon;
grant execute on function monun_private.room() to authenticated;

drop policy if exists monun_read on storage.objects;
drop policy if exists monun_write on storage.objects;
drop policy if exists monun_delete on storage.objects;
create policy monun_read on storage.objects for select to authenticated
  using (bucket_id = 'monun' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy monun_write on storage.objects for insert to authenticated
  with check (bucket_id = 'monun' and (storage.foldername(name))[1] = (select auth.uid())::text and (select monun_private.room()));
create policy monun_delete on storage.objects for delete to authenticated
  using (bucket_id = 'monun' and (storage.foldername(name))[1] = (select auth.uid())::text);
