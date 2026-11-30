-- 0052_borrar_promesas_viejas.sql
-- Qué hace: borra las funciones de promesas anteriores a 0047/0048 que ya no usa la web. Las promesas salen de
-- cartera_promesas_gestion, cartera_promesas_tabla_gestion y cartera_promesas_serie_gestion (tabla gestion).
-- Las tablas (promesa, promesa_dia) no se tocan: las llena la carga.
-- Orden: después de 0051. Quién la ejecuta: el administrador (SQL Editor). Para volver atrás, la definición de cada
-- función está en el historial de git de supabase/migrations (la migración donde se creó).

drop function if exists public.cartera_promesas(date, text[], text[], text[], text[], text[], text);
drop function if exists public.cartera_promesas_por_estado(date, text[], text[], text[], text[]);
drop function if exists public.cartera_promesas_serie(date, text[], text[], text[], text[], text[], text);
drop function if exists public.cartera_promesas_tabla(date, text, text[], text[], text[], text[], text[], text);
