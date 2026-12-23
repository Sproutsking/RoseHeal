alter table public.pharmacy_stock
  add column if not exists strength text not null default '',
  add column if not exists price_ngn integer not null default 0 check (price_ngn >= 0),
  add column if not exists active boolean not null default true;

comment on column public.pharmacy_stock.strength is 'Standardised dosage strength shown in the RoseHeal prescription catalogue.';
comment on column public.pharmacy_stock.price_ngn is 'Optional catalogue price in Nigerian naira.';
comment on column public.pharmacy_stock.active is 'Whether this medicine is available for doctor prescription selection.';

drop policy if exists "Active doctors read the pharmacy catalogue" on public.pharmacy_stock;

create policy "Active doctors read the pharmacy catalogue"
on public.pharmacy_stock for select to authenticated using (
  active and public.is_active_doctor()
  and exists (
    select 1 from public.organizations o
    where o.id = organization_id and o.active and o.role = 'pharmacy'
  )
);
