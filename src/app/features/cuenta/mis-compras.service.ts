import { Injectable, inject } from '@angular/core';
import { ESTADOS_CANDY, ESTADOS_ENTRADA, ESTADOS_ORDEN } from '../../core/models/constantes';
import { SupabaseService } from '../../core/supabase.service';
import { traducirError } from '../../core/utils/errores';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface EntradaCompraItem {
  id: string;
  butacaEtiqueta: string;
  tipoButaca: string;
  precio: number;
  estado: string;
  esPreventa: boolean;
}

export interface CandyCompraItem {
  id: string;
  cantidad: number;
  nombre: string;
  precioUnitario: number;
}

export interface OrdenClienteItem {
  id: string;
  numero: number;
  createdAt: string;
  pagadaAt: string | null;
  canceladaAt: string | null;
  estado: string;
  subtotal: number;
  descuentoCupon: number;
  creditoAplicado: number;
  total: number;
  metodoPago: string | null;
  peliculaTitulo: string;
  funcionInicio: string | null;
  salaNombre: string;
  tieneEntradasUsadas: boolean;
  entradas: EntradaCompraItem[];
  tieneCandy: boolean;
  candyEstado: string | null;
  candyItems: CandyCompraItem[];
}

export interface PaginaOrdenesResult {
  items: OrdenClienteItem[];
  total: number;
}

@Injectable({
  providedIn: 'root',
})
export class MisComprasService {
  private readonly supabase = inject(SupabaseService);

  /**
   * Lista las órdenes del usuario paginadas con orden estable (created_at DESC, id DESC).
   */
  async listarMisOrdenes(
    userId: string,
    pagina: number,
    tamanioPagina: number
  ): Promise<Result<PaginaOrdenesResult>> {
    const desde = Math.max(0, (pagina - 1) * tamanioPagina);
    const hasta = desde + tamanioPagina - 1;

    const { data, error, count } = await this.supabase.client
      .from('ordenes')
      .select(
        `
        id,
        numero,
        created_at,
        pagada_at,
        cancelada_at,
        estado,
        subtotal,
        descuento_cupon,
        credito_aplicado,
        total,
        metodo_pago,
        codigo_candy,
        candy_estado,
        entradas (
          id,
          precio,
          tipo_butaca,
          es_preventa,
          estado,
          butacas ( fila, numero ),
          funciones (
            inicio,
            salas ( nombre ),
            peliculas ( titulo )
          )
        ),
        orden_productos (
          id,
          cantidad,
          precio_unitario,
          productos ( nombre ),
          combos ( nombre )
        )
      `,
        { count: 'exact' }
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, hasta);

    if (error) {
      return { ok: false, error: traducirError(error) };
    }

    const items: OrdenClienteItem[] = (data ?? []).map((row: any) => {
      const entradasRaw: any[] = row.entradas ?? [];
      const primeraEntrada = entradasRaw[0];
      const funcion = primeraEntrada?.funciones;

      const entradas: EntradaCompraItem[] = entradasRaw.map((e: any) => ({
        id: String(e.id),
        butacaEtiqueta: e.butacas ? `${e.butacas.fila}${e.butacas.numero}` : 'Sin asignar',
        tipoButaca: String(e.tipo_butaca ?? ''),
        precio: Number(e.precio) || 0,
        estado: String(e.estado ?? ESTADOS_ENTRADA.VALIDA),
        esPreventa: Boolean(e.es_preventa),
      }));

      const candyItems: CandyCompraItem[] = (row.orden_productos ?? []).map((op: any) => ({
        id: String(op.id),
        cantidad: Number(op.cantidad) || 1,
        nombre: op.combos?.nombre
          ? `${op.combos.nombre} (Combo)`
          : op.productos?.nombre ?? 'Producto Candy Bar',
        precioUnitario: Number(op.precio_unitario) || 0,
      }));

      return {
        id: String(row.id),
        numero: Number(row.numero),
        createdAt: String(row.created_at),
        pagadaAt: row.pagada_at ?? null,
        canceladaAt: row.cancelada_at ?? null,
        estado: String(row.estado ?? ESTADOS_ORDEN.PAGADA),
        subtotal: Number(row.subtotal) || 0,
        descuentoCupon: Number(row.descuento_cupon) || 0,
        creditoAplicado: Number(row.credito_aplicado) || 0,
        total: Number(row.total) || 0,
        metodoPago: row.metodo_pago ?? null,
        peliculaTitulo: String(funcion?.peliculas?.titulo ?? 'Compra sin función asociada'),
        funcionInicio: funcion?.inicio ?? null,
        salaNombre: String(funcion?.salas?.nombre ?? '-'),
        tieneEntradasUsadas: entradas.some((e) => e.estado === ESTADOS_ENTRADA.USADA),
        entradas,
        tieneCandy: candyItems.length > 0 || Boolean(row.codigo_candy),
        candyEstado: row.candy_estado ?? (candyItems.length > 0 ? ESTADOS_CANDY.PENDIENTE : null),
        candyItems,
      };
    });

    return {
      ok: true,
      data: {
        items,
        total: count ?? items.length,
      },
    };
  }
}