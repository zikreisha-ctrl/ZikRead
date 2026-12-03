create table public.zikread_crdt (
  user_id uuid not null references auth.users(id) on delete cascade,
  document_key text not null check (length(document_key) between 1 and 100),
  revision uuid not null,
  state text not null,
  state_vector text not null,
  primary key (user_id, document_key)
);

create table public.zikread_events (
  user_id uuid not null references auth.users(id) on delete cascade,
  event_id uuid not null,
  kind text not null check (kind in ('review', 'pomodoro')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and (
    payload->>'id' is not distinct from event_id::text or
    (kind = 'review' and payload->>'id' is not distinct from ('speech/' || event_id::text))
  )),
  primary key (user_id, event_id)
);

create table public.zikread_fields (
  user_id uuid not null references auth.users(id) on delete cascade,
  entity text not null check (entity in ('academic_years', 'semesters', 'courses', 'assessments')),
  entity_id text not null check (length(entity_id) between 1 and 100),
  field text not null check (length(field) between 1 and 64 and field not in ('id', '__proto__', 'constructor', 'prototype')),
  value jsonb,
  wall bigint not null check (wall >= 0 and wall <= 9007199254740991),
  logical integer not null check (logical >= 0),
  actor uuid not null,
  primary key (user_id, entity, entity_id, field)
);

alter table public.zikread_crdt enable row level security;
alter table public.zikread_events enable row level security;
alter table public.zikread_fields enable row level security;
revoke all on public.zikread_crdt, public.zikread_events, public.zikread_fields from public, anon, authenticated;
grant select, insert on public.zikread_crdt, public.zikread_events, public.zikread_fields to authenticated;
grant update on public.zikread_crdt, public.zikread_fields to authenticated;

create policy read_crdt on public.zikread_crdt for select to authenticated using ((select auth.uid()) = user_id);
create policy insert_crdt on public.zikread_crdt for insert to authenticated with check ((select auth.uid()) = user_id);
create policy update_crdt on public.zikread_crdt for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy read_events on public.zikread_events for select to authenticated using ((select auth.uid()) = user_id);
create policy insert_events on public.zikread_events for insert to authenticated with check ((select auth.uid()) = user_id);
create policy read_fields on public.zikread_fields for select to authenticated using ((select auth.uid()) = user_id);
create policy insert_fields on public.zikread_fields for insert to authenticated with check ((select auth.uid()) = user_id);
create policy update_fields on public.zikread_fields for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Apply a batch atomically, resolving each field on the server even when writes race.
create function public.zikread_merge_fields(owner uuid, changes jsonb) returns void
language sql security invoker set search_path = '' as $$
  insert into public.zikread_fields as current_field (user_id, entity, entity_id, field, value, wall, logical, actor)
  select owner, entity, entity_id, field, value, wall, logical, actor
  from jsonb_to_recordset(changes) as input(entity text, entity_id text, field text, value jsonb, wall bigint, logical integer, actor uuid)
  order by entity, entity_id, field
  on conflict (user_id, entity, entity_id, field) do update
  set value = excluded.value, wall = excluded.wall, logical = excluded.logical, actor = excluded.actor
  where (excluded.wall, excluded.logical, excluded.actor) > (current_field.wall, current_field.logical, current_field.actor);
$$;
revoke all on function public.zikread_merge_fields(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.zikread_merge_fields(uuid, jsonb) to authenticated;

create schema if not exists zikread_private;
revoke all on schema zikread_private from public, anon, authenticated;
grant usage on schema zikread_private to service_role;
create table zikread_private.edge_usage (
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (user_id, endpoint)
);
alter table zikread_private.edge_usage enable row level security;
grant select, insert, update on zikread_private.edge_usage to service_role;

create function public.zikread_take_quota(subject uuid, operation text) returns boolean
language sql security invoker set search_path = '' as $$
  with limits(endpoint, max_hits) as (values ('teacher', 6), ('tts', 12), ('url-import', 10)),
  take as (
    insert into zikread_private.edge_usage as usage (user_id, endpoint, window_start, hits)
    select subject, limits.endpoint, date_trunc('minute', now()), 1 from limits where endpoint = operation
    on conflict (user_id, endpoint) do update
    set window_start = excluded.window_start,
        hits = case when usage.window_start < excluded.window_start then 1 else usage.hits + 1 end
    where usage.window_start < excluded.window_start
      or usage.hits < (select max_hits from limits where endpoint = operation)
    returning 1
  )
  select exists(select from take);
$$;
revoke all on function public.zikread_take_quota(uuid, text) from public, anon, authenticated;
grant execute on function public.zikread_take_quota(uuid, text) to service_role;
