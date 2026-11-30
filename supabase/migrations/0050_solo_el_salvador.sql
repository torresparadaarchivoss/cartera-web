-- 0050_solo_el_salvador.sql
-- Qué hace: el tablero solo tiene datos de El Salvador. Se registra el país en paises y clase_cuentas deja de
-- devolver datos a quien no tenga acceso a El Salvador (regla de paises_del_usuario: sin filas en acceso_paises = todos).
-- La función interna (que lee cliente_loantape con SECURITY DEFINER) deja de estar disponible para usuarios:
-- solo la llama la función pública, que verifica el acceso.
-- Orden: después de 0049. Quién la ejecuta: el administrador (SQL Editor).

insert into public.paises (id, nombre) values ('El Salvador', 'El Salvador')
on conflict (id) do nothing;

alter function public.clase_cuentas(date) rename to clase_cuentas_interna;
revoke all on function public.clase_cuentas_interna(date) from public, anon, authenticated;

create or replace function public.clase_cuentas(p_fecha date)
returns table (credito text, modalidad text, clase text, es_prorroga boolean, nuevo_mes boolean)
language sql
stable
security definer
set search_path = public
as $$
  select c.credito, c.modalidad, c.clase, c.es_prorroga, c.nuevo_mes
  from public.clase_cuentas_interna(p_fecha) c
  where exists (select 1 from public.paises_del_usuario() p where p = 'El Salvador');
$$;

revoke all on function public.clase_cuentas(date) from public, anon;
grant execute on function public.clase_cuentas(date) to authenticated;
