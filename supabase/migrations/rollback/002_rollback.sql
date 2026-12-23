-- Kthen 002: hiqet run_operation. save_expense punon si më parë; çelësat e veprimeve mbeten të ruajtur.
begin;
do $$ begin if exists (select 1 from public.app_migrations where version > '002') then raise exception 'Ktheni së pari migrimet më të reja.'; end if; end $$;
drop function if exists public.run_operation(uuid, text, uuid, jsonb);
delete from public.app_migrations where version = '002';
commit;
