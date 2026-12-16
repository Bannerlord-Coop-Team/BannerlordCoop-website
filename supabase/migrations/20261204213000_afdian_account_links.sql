-- Afdian identity links for website accounts. Private OAuth data: only the service role may read or write these tables.
create table public.afdian_oauth_states (
    state_hash text primary key check (state_hash ~ '^[a-f0-9]{64}$'),
    user_id uuid not null unique references auth.users(id) on delete cascade,
    expires_at timestamptz not null
);

create table public.afdian_accounts (
    user_id uuid primary key references auth.users(id) on delete cascade,
    afdian_user_id text not null unique check (afdian_user_id ~ '^[A-Za-z0-9_-]{1,64}$'),
    linked_at timestamptz not null default now()
);

alter table public.afdian_oauth_states enable row level security;
alter table public.afdian_accounts enable row level security;
revoke all on public.afdian_oauth_states, public.afdian_accounts from public, anon, authenticated;
grant select, insert, update, delete on public.afdian_oauth_states, public.afdian_accounts to service_role;
