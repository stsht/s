-- StarShots MLBB Vault: ACTIVE / BANNED status + ban duration & unlock tracker.
-- Apply after db-migration-part-16.sql. Safe to re-run.

alter table public.mlbb_accounts
  add column if not exists ban_started_at date,
  add column if not exists ban_days integer,
  add column if not exists ban_until date;

update public.mlbb_accounts
set status = 'BANNED'
where status = 'DELETED';

alter table public.mlbb_accounts
  drop constraint if exists mlbb_accounts_status_check;

alter table public.mlbb_accounts
  add constraint mlbb_accounts_status_check
  check (status in ('ACTIVE', 'BANNED'));