-- Apply only to an explicitly approved isolated database first. No data change.
begin;
revoke insert, update on public.queue_tickets from authenticated;
grant insert (title, description, priority, status) on public.queue_tickets to authenticated;
grant update (title, description, priority, status, updated_at) on public.queue_tickets to authenticated;
commit;
