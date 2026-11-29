-- StarShots MLBB Account Vault (/mlbb).
-- Apply after db-migration-part-15.sql. Safe to re-run.

create table if not exists public.mlbb_accounts (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  ign text not null default '',
  current_rank text not null default 'Legend III',
  highest_rank text not null default '',
  season text not null default '',
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'DELETED')),
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mlbb_accounts_status_updated_idx
  on public.mlbb_accounts (status, updated_at desc);

create unique index if not exists mlbb_accounts_email_lower_idx
  on public.mlbb_accounts (lower(email));

alter table public.mlbb_accounts enable row level security;

-- Seed initial account idempotently.
insert into public.mlbb_accounts (email, ign, current_rank, highest_rank, season, status, note)
select 'shiny-sip-unmixed@duck.com', '', 'Legend III', 'Legend III', '', 'ACTIVE', ''
where not exists (
  select 1 from public.mlbb_accounts where lower(email) = 'shiny-sip-unmixed@duck.com'
);
