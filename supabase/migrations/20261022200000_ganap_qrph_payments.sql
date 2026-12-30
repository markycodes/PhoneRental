alter table public.license_orders
  add column ganap_reference_number text unique;

create table public.payment_events (
  event_id text primary key,
  received_at timestamptz not null default now()
);

alter table public.payment_events enable row level security;
grant all on public.payment_events to service_role;

create or replace function public.fulfill_ganap_license_order(
  p_order_id uuid,
  p_reference_number text,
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
    and ganap_reference_number = p_reference_number
  for update;

  if not found then
    raise exception 'order_not_found';
  end if;

  if order_row.unit_amount * order_row.quantity <> p_amount_total
      or order_row.currency <> lower(p_currency) then
    raise exception 'payment_amount_mismatch';
  end if;

  insert into public.payment_events (event_id)
  values ('ganap:' || p_reference_number)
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

revoke all on function public.fulfill_ganap_license_order(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.fulfill_ganap_license_order(uuid, text, integer, text) to service_role;
