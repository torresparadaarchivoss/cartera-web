-- 0053_solicitud_carga.sql
-- Qué hace: botón «Cargar ahora». La web no puede correr los scripts de carga (corren en el equipo local), así que
-- el botón deja una solicitud en carga_estado (clave solicitud_carga, estado 'pedida'). Un watcher local
-- (carga_programada.py --si-solicitada, cada 5 min) la toma, corre la carga y la marca 'atendida' o 'error'.
-- Solo el administrador puede pedirla. Orden: después de 0052. Quién la ejecuta: el administrador.

create or replace function public.solicitar_carga()
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  ahora timestamptz := now();
begin
  if not public.es_super_admin() then
    raise exception 'Solo el administrador puede pedir una carga.';
  end if;
  insert into public.carga_estado (clave, ejecutado_en, estado, detalle)
  values ('solicitud_carga', ahora, 'pedida', 'Pedida desde la web')
  on conflict (clave) do update
    set ejecutado_en = excluded.ejecutado_en, estado = excluded.estado, detalle = excluded.detalle
  where public.carga_estado.estado <> 'en curso'
     or public.carga_estado.ejecutado_en < ahora - interval '3 hours';  -- un run que quedó colgado no bloquea para siempre
  if not found then
    raise exception 'Ya hay una carga en curso.';
  end if;
  return ahora;
end;
$$;

revoke execute on function public.solicitar_carga() from public, anon;
grant execute on function public.solicitar_carga() to authenticated;
