create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  contact_name text not null,
  company_name text not null,
  phone text not null,
  country text not null,
  website text not null default '',
  role text not null default 'distributor' check (role in ('distributor', 'admin')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create table public.license_orders (
  id uuid primary key,
  distributor_id uuid not null references public.profiles (id),
  stripe_checkout_id text unique,
  price_id text not null,
  quantity integer not null check (quantity between 1 and 50),
  unit_amount integer not null check (unit_amount > 0),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table public.distributor_licenses (
  id uuid primary key default gen_random_uuid(),
  distributor_id uuid not null references public.profiles (id),
  order_id uuid not null references public.license_orders (id),
  device_id text unique,
  activation_code_hash text unique,
  activation_code text,
  status text not null default 'available' check (status in ('available', 'pending', 'issued', 'used')),
  created_at timestamptz not null default now(),
  issued_at timestamptz,
  activated_at timestamptz,
  check (
    (status = 'available' and device_id is null and activation_code_hash is null and activation_code is null and issued_at is null and activated_at is null)
    or (status = 'pending' and device_id is not null and activation_code_hash is null and activation_code is null and issued_at is null and activated_at is null)
    or (status = 'issued' and device_id is not null and activation_code_hash is not null and activation_code is not null and issued_at is not null and activated_at is null)
    or (status = 'used' and device_id is not null and activation_code_hash is not null and activation_code is not null and issued_at is not null and activated_at is not null)
  )
);

create table public.stripe_events (
  event_id text primary key,
  received_at timestamptz not null default now()
);

create index profiles_pending_created_idx on public.profiles (created_at) where status = 'pending' and role = 'distributor';
create index license_orders_distributor_created_idx on public.license_orders (distributor_id, created_at desc);
create index distributor_licenses_distributor_created_idx on public.distributor_licenses (distributor_id, created_at desc);
create index distributor_licenses_status_idx on public.distributor_licenses (distributor_id, status);

create or replace function public.handle_new_distributor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (
    id, email, contact_name, company_name, phone, country, website, role, status
  ) values (
    new.id,
    lower(coalesce(new.email, '')),
    left(coalesce(new.raw_user_meta_data ->> 'contact_name', ''), 120),
    left(coalesce(new.raw_user_meta_data ->> 'company_name', ''), 160),
    left(coalesce(new.raw_user_meta_data ->> 'phone', ''), 40),
    left(coalesce(new.raw_user_meta_data ->> 'country', ''), 100),
    left(coalesce(new.raw_user_meta_data ->> 'website', ''), 240),
    'distributor',
    'pending'
  );
  return new;
end;
$$;

create trigger on_auth_user_created_distributor
  after insert on auth.users
  for each row execute function public.handle_new_distributor();

create or replace function public.is_loop_rental_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
set row_security = off
as $$
  select exists (
    select 1
    from public.profiles
    where id = auth.uid()
      and role = 'admin'
      and status = 'approved'
  );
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

create or replace function public.activate_distributor_license(
  p_device_id text,
  p_activation_code_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  license_row public.distributor_licenses%rowtype;
begin
  select * into license_row
  from public.distributor_licenses
  where device_id = p_device_id
    and activation_code_hash = p_activation_code_hash
  for update;

  if not found then
    return false;
  end if;
  if license_row.status = 'used' then
    return true;
  end if;
  if license_row.status <> 'issued' then
    return false;
  end if;

  update public.distributor_licenses
  set status = 'used', activated_at = now()
  where id = license_row.id;
  return true;
end;
$$;

create or replace function public.fulfill_license_order(
  p_order_id uuid,
  p_event_id text,
  p_checkout_id text,
  p_amount_total integer,
  p_currency text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
set row_security = off
as $$
declare
  order_row public.license_orders%rowtype;
  inserted_event integer;
begin
  select * into order_row
  from public.license_orders
  where id = p_order_id
    and stripe_checkout_id = p_checkout_id
  for update;

  if not found then
    raise exception 'order_not_found';
  end if;

  if order_row.unit_amount * order_row.quantity <> p_amount_total
      or order_row.currency <> lower(p_currency) then
    raise exception 'payment_amount_mismatch';
  end if;

  insert into public.stripe_events (event_id)
  values (p_event_id)
  on conflict do nothing;
  get diagnostics inserted_event = row_count;
  if inserted_event = 0 then
    return true;
  end if;

  if order_row.status = 'paid' then
    return true;
  end if;
  if order_row.status <> 'pending' then
    raise exception 'order_not_pending';
  end if;

  update public.license_orders
  set status = 'paid', paid_at = now()
  where id = p_order_id;

  insert into public.distributor_licenses (distributor_id, order_id)
  select order_row.distributor_id, p_order_id
  from generate_series(1, order_row.quantity);

  return true;
end;
$$;

alter table public.profiles enable row level security;
alter table public.license_orders enable row level security;
alter table public.distributor_licenses enable row level security;
alter table public.stripe_events enable row level security;

grant select on public.profiles, public.license_orders, public.distributor_licenses to authenticated;
grant all on public.profiles, public.license_orders, public.distributor_licenses, public.stripe_events to service_role;
revoke all on function public.is_loop_rental_admin() from public, anon;
revoke all on function public.reserve_distributor_license(uuid, text) from public, anon, authenticated;
revoke all on function public.complete_distributor_license(uuid, text, text) from public, anon, authenticated;
revoke all on function public.activate_distributor_license(text, text) from public, anon, authenticated;
revoke all on function public.fulfill_license_order(uuid, text, text, integer, text) from public, anon, authenticated;
grant execute on function public.is_loop_rental_admin() to authenticated;
grant execute on function public.reserve_distributor_license(uuid, text) to service_role;
grant execute on function public.complete_distributor_license(uuid, text, text) to service_role;
grant execute on function public.activate_distributor_license(text, text) to service_role;
grant execute on function public.fulfill_license_order(uuid, text, text, integer, text) to service_role;

create policy "Users can read their own distributor profile"
  on public.profiles for select to authenticated
  using (id = auth.uid());
create policy "Admins can read distributor profiles"
  on public.profiles for select to authenticated
  using (public.is_loop_rental_admin());
create policy "Distributors can read their own orders"
  on public.license_orders for select to authenticated
  using (distributor_id = auth.uid());
create policy "Admins can read all orders"
  on public.license_orders for select to authenticated
  using (public.is_loop_rental_admin());
create policy "Distributors can read their own licenses"
  on public.distributor_licenses for select to authenticated
  using (distributor_id = auth.uid());
create policy "Admins can read all licenses"
  on public.distributor_licenses for select to authenticated
  using (public.is_loop_rental_admin());
