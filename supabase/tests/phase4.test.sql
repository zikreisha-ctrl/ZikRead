begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

insert into auth.users (id, email) values
  ('11111111-1111-4111-8111-111111111111', 'phase4-first@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'phase4-second@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub', '11111111-1111-4111-8111-111111111111', true);
select lives_ok($$insert into public.zikread_crdt values
  ('11111111-1111-4111-8111-111111111111', 'note:workspace', gen_random_uuid(), 'AAA=', 'AA==')$$,
  'A user can create an owned CRDT snapshot');
select lives_ok($$insert into public.zikread_events values
  ('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','pomodoro',
    '{"id":"33333333-3333-4333-8333-333333333333","completedAt":100}') on conflict do nothing$$,
  'A user can append an event');
select lives_ok($$insert into public.zikread_events values
  ('11111111-1111-4111-8111-111111111111','33333333-3333-4333-8333-333333333333','pomodoro',
    '{"id":"33333333-3333-4333-8333-333333333333","completedAt":999}') on conflict do nothing$$,
  'The same event UUID can be safely retried');
select is((select payload->>'completedAt' from zikread_events), '100', 'A retry preserves the first event');
select throws_ok($$update public.zikread_events set kind = 'review'$$, '42501', null, 'Events are immutable');
select throws_ok($$delete from public.zikread_events$$, '42501', null, 'Events are append-only');
select lives_ok($$select public.zikread_merge_fields('11111111-1111-4111-8111-111111111111',
  '[{"entity":"courses","entity_id":"c","field":"name","value":"Latest","wall":200,"logical":0,"actor":"11111111-1111-4111-8111-111111111111"}]'
)$$, 'A user can write an owned metadata field');
select lives_ok($$select public.zikread_merge_fields('11111111-1111-4111-8111-111111111111', '[
  {"entity":"courses","entity_id":"c","field":"name","value":"Stale","wall":100,"logical":1,"actor":"22222222-2222-4222-8222-222222222222"},
  {"entity":"courses","entity_id":"c","field":"code","value":"CHEM","wall":100,"logical":1,"actor":"22222222-2222-4222-8222-222222222222"}
]')$$, 'Independent fields can arrive with older clocks');
select is((select value #>> '{}' from zikread_fields where field = 'name'), 'Latest', 'A stale clock cannot replace a field');
select is((select value #>> '{}' from zikread_fields where field = 'code'), 'CHEM', 'A different field merges independently');
select throws_ok($$select public.zikread_take_quota('11111111-1111-4111-8111-111111111111', 'teacher')$$,
  '42501', null, 'Clients cannot call the quota RPC');

select set_config('request.jwt.claim.sub', '22222222-2222-4222-8222-222222222222', true);
select is((select (select count(*) from zikread_crdt) + (select count(*) from zikread_events)
  + (select count(*) from zikread_fields)), 0::bigint, 'Another user cannot read any owned sync data');
select throws_ok($$insert into public.zikread_crdt values
  ('11111111-1111-4111-8111-111111111111', 'ink:other', gen_random_uuid(), 'AAA=', 'AA==')$$,
  '42501', null, 'Another user cannot insert a foreign snapshot');

select throws_ok($$select public.zikread_merge_fields('11111111-1111-4111-8111-111111111111',
  '[{"entity":"courses","entity_id":"c","field":"name","value":"Foreign","wall":300,"logical":0,"actor":"22222222-2222-4222-8222-222222222222"}]'
)$$, '42501', null, 'Another user cannot merge a field for the owner');
select lives_ok($$insert into public.zikread_events values
  ('22222222-2222-4222-8222-222222222222','44444444-4444-4444-8444-444444444444','review',
    '{"id":"speech/44444444-4444-4444-8444-444444444444","source":"speech"}')$$,
  'A speech review retains its original ID and uses the attempt UUID for deduplication');

set local role anon;
select throws_ok($$select * from public.zikread_crdt$$, '42501', null, 'Anonymous clients cannot read sync data');

set local role service_role;
create temporary table phase4_quota_test (allowed boolean);
do $$
begin
  for i in 1..7 loop
    insert into phase4_quota_test values (public.zikread_take_quota('11111111-1111-4111-8111-111111111111', 'teacher'));
  end loop;
end
$$;
select is((select count(*) from phase4_quota_test where allowed), 6::bigint, 'Quota atomically rejects requests beyond its limit');
reset role;

select * from finish();
rollback;
