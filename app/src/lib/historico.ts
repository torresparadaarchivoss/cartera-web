// Lectura de los marts publicados por plataforma/datos (Videos/plataforma/ARQUITECTURA.md). Son datos ya procesados:
// la web solo los selecciona, no recalcula reglas. Pocas filas por vista (cierres mensuales, cosechas).
import { supabase } from './supabase'
import { memo } from './cache'

export interface CierreMes {
  mes: string
  f_reporte: string
  tipo_cartera: 'Administrativa' | 'Legal'
  bucket: number | null
  tipo_credito: string
  cuentas: number
  saldo: number
  cuentas_90: number
  saldo_90: number
}

export interface PagoMes {
  mes: string
  canal: string
  tipo_cartera: string
  pagos: number
  monto: number
  hasta: string
}

export interface FpdDia {
  fecha_medida: string
  dia: number
  cosecha: string
  es_prorroga: boolean
  creditos: number
  creditos_fpd: number
  saldopagare: number
  saldopagare_fpd: number
}

export interface Publicacion {
  mart: string
  publicado_en: string
  hasta: string | null
}

async function todo<T>(vista: string, columnas = '*'): Promise<T[]> {
  return memo(`mart:${vista}`, async () => {
    const r = await supabase.from(vista).select(columnas).limit(5000)
    if (r.error) throw new Error(r.error.message)
    return (r.data ?? []) as T[]
  })
}

export const cierresMes = () =>
  todo<CierreMes>('v_mart_cartera_cierre_mes', 'mes,f_reporte,tipo_cartera,bucket,tipo_credito,cuentas,saldo,cuentas_90,saldo_90')
export const pagosMes = () => todo<PagoMes>('v_mart_pagos_mes', 'mes,canal,tipo_cartera,pagos,monto,hasta')
export const fpdDia = () => todo<FpdDia>('v_mart_fpd_dia')
export const publicacion = () => todo<Publicacion>('v_mart_publicacion', 'mart,publicado_en,hasta')
