begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

insert into auth.users(id,email) values
 ('11111111-1111-4111-8111-111111111111','alpha@example.invalid'),
 ('22222222-2222-4222-8222-222222222222','beta@example.invalid');
insert into public.queue_tickets (id, owner_id, title) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','Alpha ticket'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222','Beta ticket');

select ok((select relrowsecurity from pg_class where oid='public.queue_tickets'::regclass),'RLS enabled');
select ok(not has_table_privilege('anon','public.queue_tickets','SELECT'),'anon cannot read tickets');
select ok(not has_column_privilege('authenticated','public.queue_tickets','owner_id','INSERT'),'owner is server default on insert');
select ok(not has_column_privilege('authenticated','public.queue_tickets','owner_id','UPDATE'),'owner cannot be reassigned');
select ok(not has_column_privilege('authenticated','public.queue_tickets','id','UPDATE'),'ticket ID cannot be reassigned');
select ok(not has_column_privilege('authenticated','public.queue_tickets','created_at','UPDATE'),'creation timestamp cannot be modified');

set local role authenticated;
set local "request.jwt.claim.sub" = '11111111-1111-4111-8111-111111111111';
select is((select count(*)::int from public.queue_tickets),1,'owner reads only their own ticket');
select lives_ok($$insert into public.queue_tickets(title) values('New alpha ticket')$$,'owner can create with default identity');
select is((select count(*)::int from public.queue_tickets),2,'new ticket belongs to owner');
select lives_ok($$update public.queue_tickets set status='Resolved' where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,'owner can edit own ticket');
select is((select status from public.queue_tickets where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),'Resolved'::text,'owner update persists');
select lives_ok($$update public.queue_tickets set status='Resolved' where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$,'cross-account update is filtered without error');
select lives_ok($$delete from public.queue_tickets where id='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'$$,'cross-account delete is filtered without error');
select lives_ok($$delete from public.queue_tickets where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'$$,'owner can delete own ticket');
select is((select count(*)::int from public.queue_tickets where id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),0,'owner delete persists');
set local "request.jwt.claim.sub" = '22222222-2222-4222-8222-222222222222';
select is((select count(*)::int from public.queue_tickets where status='Open'),1,'second account ticket remains intact');

reset role;
select * from finish();
rollback;

