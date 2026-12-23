create table if not exists public.rider_locations (
  rider_id uuid primary key references public.profiles(id) on delete cascade,
  latitude double precision not null, longitude double precision not null,
  accuracy double precision, updated_at timestamptz not null default now());
alter table public.rider_locations enable row level security;
drop policy if exists "admin or own location" on public.rider_locations;
create policy "admin or own location" on public.rider_locations for select to authenticated
using (rider_id = auth.uid() or public.is_admin());
grant select on public.rider_locations to authenticated;
create or replace function public.report_location(p_lat double precision, p_lng double precision, p_accuracy double precision)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and active and role = 'rider')
  then raise exception 'حساب المندوب غير مفعل'; end if;
  insert into public.rider_locations values (auth.uid(), p_lat, p_lng, p_accuracy, now())
  on conflict (rider_id) do update set latitude = p_lat, longitude = p_lng, accuracy = p_accuracy, updated_at = now();
end; $$;
revoke all on function public.report_location(double precision,double precision,double precision) from public;
grant execute on function public.report_location(double precision,double precision,double precision) to authenticated;
