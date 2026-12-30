alter table public.distributor_licenses
  add column if not exists activation_code text;

do $$
declare
  status_check text;
  state_check text;
begin
  select pg_get_constraintdef(oid)
  into status_check
  from pg_constraint
  where conrelid = 'public.distributor_licenses'::regclass
    and conname = 'distributor_licenses_status_check';

  if status_check is null then
    alter table public.distributor_licenses
      add constraint distributor_licenses_status_check
      check (status in ('available', 'pending', 'issued', 'used'));
  elsif status_check not ilike '%pending%' then
    alter table public.distributor_licenses
      drop constraint distributor_licenses_status_check;
    alter table public.distributor_licenses
      add constraint distributor_licenses_status_check
      check (status in ('available', 'pending', 'issued', 'used'));
  end if;

  select pg_get_constraintdef(oid)
  into state_check
  from pg_constraint
  where conrelid = 'public.distributor_licenses'::regclass
    and conname = 'distributor_licenses_check';

  if state_check is not null and state_check not ilike '%activation_code%' then
    alter table public.distributor_licenses
      drop constraint distributor_licenses_check;
    alter table public.distributor_licenses
      add constraint distributor_licenses_check
      check (
        (status = 'available' and device_id is null and activation_code_hash is null and activation_code is null and issued_at is null and activated_at is null)
        or (status = 'pending' and device_id is not null and activation_code_hash is null and activation_code is null and issued_at is null and activated_at is null)
        or (status = 'issued' and device_id is not null and activation_code_hash is not null and issued_at is not null and activated_at is null)
        or (status = 'used' and device_id is not null and activation_code_hash is not null and issued_at is not null and activated_at is not null)
      );
  end if;
end;
$$;

create or replace function public.reserve_distributor_license(
  p_distributor_id uuid,
  p_device_id text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  claimed_id uuid;
begin
  if not exists (
    select 1 from public.profiles
    where id = p_distributor_id and role = 'distributor' and status = 'approved'
  ) then
    raise exception 'distributor_not_approved';
  end if;

  select id into claimed_id
  from public.distributor_licenses
  where device_id = p_device_id;
  if claimed_id is not null then
    if exists (
      select 1 from public.distributor_licenses
      where id = claimed_id
        and distributor_id = p_distributor_id
        and status in ('pending', 'issued', 'used')
    ) then
      return claimed_id;
    end if;
    raise exception 'device_already_assigned';
  end if;

  select id into claimed_id
  from public.distributor_licenses
  where distributor_id = p_distributor_id and status = 'available'
  order by created_at, id
  limit 1
  for update skip locked;

  if claimed_id is null then
    raise exception 'no_license_credits';
  end if;

  update public.distributor_licenses
  set device_id = p_device_id,
      status = 'pending'
  where id = claimed_id;

  return claimed_id;
end;
$$;

create or replace function public.complete_distributor_license(
  p_license_id uuid,
  p_activation_code_hash text,
  p_activation_code text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
begin
  update public.distributor_licenses
  set activation_code_hash = p_activation_code_hash,
      activation_code = p_activation_code,
      status = 'issued',
      issued_at = now()
  where id = p_license_id
    and status = 'pending';
  return found;
end;
$$;

revoke all on function public.reserve_distributor_license(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_distributor_license(uuid, text, text) from public, anon, authenticated;
grant execute on function public.reserve_distributor_license(uuid, text) to service_role;
grant execute on function public.complete_distributor_license(uuid, text, text) to service_role;

alter table public.profiles enable row level security;
alter table public.license_orders enable row level security;
alter table public.distributor_licenses enable row level security;
alter table public.stripe_events enable row level security;

grant select on public.profiles, public.license_orders, public.distributor_licenses to authenticated;
grant all on public.profiles, public.license_orders, public.distributor_licenses, public.stripe_events to service_role;

do $$
begin
  if exists (
    select 1
    from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgname = 'on_auth_user_created_distributor'
      and not tgisinternal
      and tgfoid <> 'public.handle_new_distributor()'::regprocedure
  ) then
    raise exception 'on_auth_user_created_distributor exists with a different function';
  end if;

  if not exists (
    select 1
    from pg_trigger
    where tgrelid = 'auth.users'::regclass
      and tgfoid = 'public.handle_new_distributor()'::regprocedure
      and not tgisinternal
  ) then
    execute 'create trigger on_auth_user_created_distributor
      after insert on auth.users
      for each row execute function public.handle_new_distributor()';
  end if;
end;
$$;
