begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(1);

select is_empty(
  $$
    select format('%I.%I', namespace.nspname, relation.relname)
    from pg_class as relation
    join pg_namespace as namespace on namespace.oid = relation.relnamespace
    where namespace.nspname in ('public', 'graphql_public')
      and relation.relkind in ('r', 'p')
      and not relation.relrowsecurity
    order by 1
  $$,
  'Tables in the exposed schemas have row-level security enabled'
);

select * from finish();

rollback;
