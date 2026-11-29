-- 0046_gestion_estado_promesa.sql
-- Qué hace: agrega a gestion el estado de la promesa (estado_promesa de MCCOLLECT: Cumplida, Pendiente…) para el filtro
-- de la tabla de gestiones de Cuentas a gestionar. Las filas anteriores quedan con '' hasta correr la carga completa
-- (scripts/cargar_detalle.py --mes AAAA-MM --completo o la carga programada del mes).
-- Orden: después de 0045. Quién la ejecuta: el administrador.

alter table public.gestion
  add column if not exists estado_promesa text not null default '';
