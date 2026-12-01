import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../../../core/supabase.service';
import { ESTADOS_ENTRADA, ESTADOS_FUNCION, ESTADOS_ORDEN } from '../../../core/models/constantes';
import { Result, fail, ok } from '../../../core/utils/result';
import { traducirError } from '../../../core/utils/errores';
import { ahoraAR, fechaYMDAR, finDelDiaAR, inicioDelDiaAR, sumarDiasYMDAR, } from '../../../core/utils/fechas';

export interface FilaFacturacionDiaria {
  fechaYMD: string;
  entradasVendidas: number;
  facturacionEntradas: number;
  facturacionCandy: number;
  facturacionTotal: number;
  cantidadOrdenes: number;
}

export interface ResumenFacturacionRango {
  totalFacturado: number;
  totalEntradas: number;
  totalCandy: number;
  entradasVendidas: number;
  cantidadOrdenes: number;
}

export interface ReporteFacturacionRango {
  desdeYMD: string;
  hastaYMD: string;
  filas: FilaFacturacionDiaria[];
  resumen: ResumenFacturacionRango;
}

export type PeriodoTopPeliculas = 'semana' | 'mes';

export interface PeliculaMasVistaItem {
  peliculaId: string;
  titulo: string;
  entradasVistas: number;
}

export interface ProductoCandyVendidoItem {
  productoId: string;
  nombre: string;
  unidadesVendidas: number;
  recaudacionBruta: number;
}

interface OrdenReporteRow {
  id: string;
  total: number;
  pagada_at: string;
  entradas: Array<{
    id: string;
    precio: number;
    estado: string;
    funciones?: {
      peliculas?: { activa?: boolean } | null;
    } | null;
  }> | null;
  orden_productos: Array<{
    id: string;
    cantidad: number;
    precio_unitario: number;
    productos?: { activo?: boolean } | null;
    combos?: { activo?: boolean } | null;
  }> | null;
}

interface EntradaPeliculaRow {
  id: string;
  estado: string;
  ordenes: {
    estado: string;
    pagada_at: string;
  } | null;
  funciones: {
    pelicula_id: string;
    peliculas: {
      id: string;
      titulo: string;
      activa: boolean;
    } | null;
  } | null;
}

interface OrdenProductoCandyRow {
  id: string;
  cantidad: number;
  precio_unitario: number;
  producto_id: string | null;
  ordenes: {
    estado: string;
  } | null;
  productos: {
    id: string;
    nombre: string;
    activo: boolean;
  } | null;
}

function redondearMoneda(valor: number): number {
  if (!Number.isFinite(valor)) return 0;
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

@Injectable({
  providedIn: 'root',
})
export class AdminReportesService {
  private readonly supabase = inject(SupabaseService);
  private readonly TAMANIO_LOTE = 1000;

  /**
   * RF-REP-01: Obtiene facturación por día y entradas vendidas en un rango [desdeYMD, hastaYMD]
   * en calendario America/Argentina/Buenos_Aires, sin truncar >1000 filas y rellenando días sin ventas en cero.
   */
  async obtenerFacturacionPorRango(
    desdeYMD: string,
    hastaYMD: string
  ): Promise<Result<ReporteFacturacionRango>> {
    if (!desdeYMD || !hastaYMD) {
      return fail('Seleccioná ambas fechas (desde y hasta) para generar el reporte.');
    }

    if (desdeYMD > hastaYMD) {
      return fail('La fecha "Desde" no puede ser posterior a la fecha "Hasta".');
    }

    const inicioIso = inicioDelDiaAR(desdeYMD);
    const finIso = finDelDiaAR(hastaYMD);

    const ordenesPagadas: OrdenReporteRow[] = [];
    let offset = 0;

    while (true) {
      const { data, error } = await this.supabase.client
        .from('ordenes')
        .select(
          `
          id,
          total,
          pagada_at,
          entradas (
            id,
            precio,
            estado,
            funciones (
              peliculas ( activa )
            )
          ),
          orden_productos (
            id,
            cantidad,
            precio_unitario,
            productos ( activo ),
            combos ( activo )
          )
        `
        )
        .eq('estado', ESTADOS_ORDEN.PAGADA)
        .not('pagada_at', 'is', null)
        .gte('pagada_at', inicioIso)
        .lte('pagada_at', finIso)
        .order('pagada_at', { ascending: true })
        .order('id', { ascending: true })
        .range(offset, offset + this.TAMANIO_LOTE - 1);

      if (error) {
        return fail(traducirError(error));
      }

      const lote = (data ?? []) as unknown as OrdenReporteRow[];
      ordenesPagadas.push(...lote);

      if (lote.length < this.TAMANIO_LOTE) {
        break;
      }
      offset += this.TAMANIO_LOTE;
    }

    const mapaDias = new Map<string, FilaFacturacionDiaria>();
    let cursor = desdeYMD;
    let guardia = 0;
    while (cursor <= hastaYMD && guardia < 3660) {
      mapaDias.set(cursor, {
        fechaYMD: cursor,
        entradasVendidas: 0,
        facturacionEntradas: 0,
        facturacionCandy: 0,
        facturacionTotal: 0,
        cantidadOrdenes: 0,
      });
      cursor = sumarDiasYMDAR(cursor, 1);
      guardia++;
    }

    let totalFacturado = 0;
    let totalEntradas = 0;
    let totalCandy = 0;
    let entradasVendidas = 0;
    let cantidadOrdenes = 0;

    for (const orden of ordenesPagadas) {
      const fechaDiaAR = fechaYMDAR(orden.pagada_at);
      const fila = mapaDias.get(fechaDiaAR);
      if (!fila) continue;

      const entradasActivas = (orden.entradas ?? []).filter(
        (e) =>
          e.estado !== ESTADOS_ENTRADA.CANCELADA &&
          (e.funciones?.peliculas?.activa ?? true) === true
      );

      const productosActivos = (orden.orden_productos ?? []).filter((op) => {
        if (op.productos) return op.productos.activo !== false;
        if (op.combos) return op.combos.activo !== false;
        return true;
      });

      const brutoEntradas = entradasActivas.reduce((acc, e) => acc + (Number(e.precio) || 0), 0);
      const brutoCandy = productosActivos.reduce(
        (acc, op) => acc + (Number(op.precio_unitario) || 0) * (Number(op.cantidad) || 0),
        0
      );
      const brutoOrden = brutoEntradas + brutoCandy;
      const totalCobradoOrden = redondearMoneda(Number(orden.total) || 0);

      let montoEntradasOrden = 0;
      let montoCandyOrden = 0;

      if (brutoOrden > 0) {
        montoEntradasOrden = redondearMoneda((totalCobradoOrden * brutoEntradas) / brutoOrden);
        montoCandyOrden = redondearMoneda(Math.max(0, totalCobradoOrden - montoEntradasOrden));
      } else if (entradasActivas.length > 0 && productosActivos.length === 0) {
        montoEntradasOrden = totalCobradoOrden;
      } else if (productosActivos.length > 0 && entradasActivas.length === 0) {
        montoCandyOrden = totalCobradoOrden;
      }

      const cantEntradasOrden = entradasActivas.length;

      fila.entradasVendidas += cantEntradasOrden;
      fila.facturacionEntradas = redondearMoneda(fila.facturacionEntradas + montoEntradasOrden);
      fila.facturacionCandy = redondearMoneda(fila.facturacionCandy + montoCandyOrden);
      fila.facturacionTotal = redondearMoneda(fila.facturacionTotal + totalCobradoOrden);
      fila.cantidadOrdenes += 1;

      entradasVendidas += cantEntradasOrden;
      totalEntradas = redondearMoneda(totalEntradas + montoEntradasOrden);
      totalCandy = redondearMoneda(totalCandy + montoCandyOrden);
      totalFacturado = redondearMoneda(totalFacturado + totalCobradoOrden);
      cantidadOrdenes += 1;
    }

    const filas = Array.from(mapaDias.values()).sort((a, b) =>
      a.fechaYMD.localeCompare(b.fechaYMD)
    );

    return ok({
      desdeYMD,
      hastaYMD,
      filas,
      resumen: {
        totalFacturado,
        totalEntradas,
        totalCandy,
        entradasVendidas,
        cantidadOrdenes,
      },
    });
  }

  /**
   * Top 5 películas más vistas en la última semana (7 días AR) o último mes (30 días AR).
   * DECISIÓN PROPIA: mide exclusivamente entradas efectivamente validadas en sala (estado = 'usada')
   * en órdenes pagadas no canceladas, excluyendo películas con baja lógica (activa = false).
   */
  async obtenerPeliculasMasVistas(
    periodo: PeriodoTopPeliculas
  ): Promise<Result<PeliculaMasVistaItem[]>> {
    const hoyYMD = ahoraAR().fechaISO;
    const diasAtras = periodo === 'semana' ? 6 : 29;
    const desdeYMD = sumarDiasYMDAR(hoyYMD, -diasAtras);

    const inicioIso = inicioDelDiaAR(desdeYMD);
    const finIso = finDelDiaAR(hoyYMD);

    const filas: EntradaPeliculaRow[] = [];
    let offset = 0;

    while (true) {
      const { data, error } = await this.supabase.client
        .from('entradas')
        .select(
          `
          id,
          estado,
          ordenes!inner (
            estado,
            pagada_at
          ),
          funciones!inner (
            pelicula_id,
            estado,
            peliculas!inner (
              id,
              titulo,
              activa
            )
          )
        `
        )
        .eq('estado', ESTADOS_ENTRADA.USADA)
        .eq('ordenes.estado', ESTADOS_ORDEN.PAGADA)
        .neq('funciones.estado', ESTADOS_FUNCION.CANCELADA)
        .eq('funciones.peliculas.activa', true)
        .gte('ordenes.pagada_at', inicioIso)
        .lte('ordenes.pagada_at', finIso)
        .order('id', { ascending: true })
        .range(offset, offset + this.TAMANIO_LOTE - 1);

      if (error) {
        return fail(traducirError(error));
      }

      const lote = (data ?? []) as unknown as EntradaPeliculaRow[];
      filas.push(...lote);

      if (lote.length < this.TAMANIO_LOTE) {
        break;
      }
      offset += this.TAMANIO_LOTE;
    }

    const acumulado = new Map<string, PeliculaMasVistaItem>();

    for (const row of filas) {
      const peli = row.funciones?.peliculas;
      if (!peli || peli.activa === false) continue;

      const actual = acumulado.get(peli.id);
      if (actual) {
        actual.entradasVistas += 1;
      } else {
        acumulado.set(peli.id, {
          peliculaId: peli.id,
          titulo: peli.titulo,
          entradasVistas: 1,
        });
      }
    }

    const top5 = Array.from(acumulado.values())
      .sort(
        (a, b) => b.entradasVistas - a.entradasVistas || a.titulo.localeCompare(b.titulo, 'es-AR')
      )
      .slice(0, 5);

    return ok(top5);
  }

  /**
   * RF-REP-04: Ranking de productos de Candy Bar más vendidos por cantidad de unidades.
   * DECISIÓN PROPIA: contabiliza productos individuales activos (producto_id != null) en órdenes pagadas.
   */
  async obtenerTopProductosCandy(limite = 5): Promise<Result<ProductoCandyVendidoItem[]>> {
    const filas: OrdenProductoCandyRow[] = [];
    let offset = 0;

    while (true) {
      const { data, error } = await this.supabase.client
        .from('orden_productos')
        .select(
          `
          id,
          cantidad,
          precio_unitario,
          producto_id,
          ordenes!inner (
            estado
          ),
          productos!inner (
            id,
            nombre,
            activo
          )
        `
        )
        .not('producto_id', 'is', null)
        .eq('ordenes.estado', ESTADOS_ORDEN.PAGADA)
        .eq('productos.activo', true)
        .order('id', { ascending: true })
        .range(offset, offset + this.TAMANIO_LOTE - 1);

      if (error) {
        return fail(traducirError(error));
      }

      const lote = (data ?? []) as unknown as OrdenProductoCandyRow[];
      filas.push(...lote);

      if (lote.length < this.TAMANIO_LOTE) {
        break;
      }
      offset += this.TAMANIO_LOTE;
    }

    const acumulado = new Map<string, ProductoCandyVendidoItem>();

    for (const row of filas) {
      const prod = row.productos;
      if (!prod || prod.activo === false) continue;

      const cant = Math.max(0, Number(row.cantidad) || 0);
      const bruto = redondearMoneda(cant * (Number(row.precio_unitario) || 0));

      const actual = acumulado.get(prod.id);
      if (actual) {
        actual.unidadesVendidas += cant;
        actual.recaudacionBruta = redondearMoneda(actual.recaudacionBruta + bruto);
      } else {
        acumulado.set(prod.id, {
          productoId: prod.id,
          nombre: prod.nombre,
          unidadesVendidas: cant,
          recaudacionBruta: bruto,
        });
      }
    }

    const ranking = Array.from(acumulado.values())
      .sort(
        (a, b) =>
          b.unidadesVendidas - a.unidadesVendidas || a.nombre.localeCompare(b.nombre, 'es-AR')
      )
      .slice(0, limite);

    return ok(ranking);
  }
}
