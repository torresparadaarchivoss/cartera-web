-- 0056_loantape_mora.sql
-- Qué hace: tabla de mora del cierre de loantape (status, días de mora y saldo por crédito), sin datos personales.
-- Para la proyección del 90+ del Resumen (réplica de services/proyeccion90.py: universo = status 0 del cierre anterior
-- al mes, días de mora de inicio del cierre). Lectura para cualquier usuario autenticado; no contiene datos personales
-- (esos siguen en cliente_loantape, solo super admin).
-- Orden: después de 0055. Quién la ejecuta: el administrador. Después, correr la carga (scripts/cargar_detalle_web.py).

create table if not exists public.loantape_mora (
  credito text not null,
  f_cierre date not null,
  status smallint,
  diasmora integer,
  saldo numeric(14, 2),
  constraint loantape_mora_pkey primary key (credito)
);

alter table public.loantape_mora enable row level security;

create policy loantape_mora_lectura on public.loantape_mora
  for select to authenticated
  using (true);

create policy loantape_mora_escritura_admin on public.loantape_mora
  for all to authenticated
  using (public.es_super_admin())
  with check (public.es_super_admin());

grant select on public.loantape_mora to authenticated;
