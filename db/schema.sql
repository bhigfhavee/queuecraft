create table public.queue_tickets (
 id uuid primary key default gen_random_uuid(),
 owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 title text not null check (char_length(trim(title)) between 3 and 100),
 description text not null default '' check (char_length(description) <= 1500),
 priority text not null default 'Normal' check (priority in ('Low','Normal','High','Urgent')),
 status text not null default 'Open' check (status in ('Open','In progress','Resolved')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index queue_tickets_owner_status_idx on public.queue_tickets(owner_id, status, updated_at desc);
alter table public.queue_tickets enable row level security;
revoke all on public.queue_tickets from anon, authenticated;
grant select, delete on public.queue_tickets to authenticated;
grant insert (title, description, priority, status) on public.queue_tickets to authenticated;
grant update (title, description, priority, status, updated_at) on public.queue_tickets to authenticated;
create policy "owner reads own tickets" on public.queue_tickets for select to authenticated using ((select auth.uid())=owner_id);
create policy "owner creates own tickets" on public.queue_tickets for insert to authenticated with check ((select auth.uid())=owner_id);
create policy "owner edits own tickets" on public.queue_tickets for update to authenticated using ((select auth.uid())=owner_id) with check ((select auth.uid())=owner_id);
create policy "owner removes own tickets" on public.queue_tickets for delete to authenticated using ((select auth.uid())=owner_id);
