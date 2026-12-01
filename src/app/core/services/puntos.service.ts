import { Injectable, inject } from '@angular/core';
import { Recompensa, TipoMovimientoPuntos, TipoRecompensa } from '../models/database.types';
import { SupabaseService } from '../supabase.service';
import { traducirError } from '../utils/errores';
import { Result, fail, ok } from '../utils/result';

export interface MovimientoPuntoItem {
  id: string;
  tipo: TipoMovimientoPuntos;
  puntos: number;
  ordenId: string | null;
  numeroOrden: number | null;
  descripcion: string | null;
  createdAt: string;
}

export interface RecompensaCatalogoItem extends Recompensa {
  productoNombre: string | null;
  productoActivo: boolean | null;
}

export interface CanjeClienteItem {
  id: string;
  recompensaId: string;
  recompensaDescripcion: string;
  recompensaTipo: TipoRecompensa;
  productoId: string | null;
  productoNombre: string | null;
  costoPuntos: number;
  ordenId: string | null;
  numeroOrden: number | null;
  createdAt: string;
}

@Injectable({
  providedIn: 'root',
})
export class PuntosService {
  private readonly supabase = inject(SupabaseService);

  /** Calcula el saldo actual de puntos (suma con signo de puntos_movimientos). */
  async obtenerSaldo(userId: string): Promise<Result<number>> {
    const { data, error } = await this.supabase.client
      .from('puntos_movimientos')
      .select('puntos')
      .eq('user_id', userId);

    if (error) return fail(traducirError(error));

    const total = (data ?? []).reduce((acc, row) => acc + (Number(row.puntos) || 0), 0);
    return ok(Math.max(0, total));
  }

  /** Lista paginada de movimientos de puntos con orden estable (created_at DESC, id DESC). */
  async listarMovimientos(
    userId: string,
    pagina: number,
    tamanioPagina: number
  ): Promise<Result<{ items: MovimientoPuntoItem[]; total: number }>> {
    const desde = Math.max(0, (pagina - 1) * tamanioPagina);
    const hasta = desde + tamanioPagina - 1;

    const { data, error, count } = await this.supabase.client
      .from('puntos_movimientos')
      .select('id, tipo, puntos, orden_id, descripcion, created_at, ordenes ( numero )', { count: 'exact' })
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, hasta);

    if (error) return fail(traducirError(error));

    const items: MovimientoPuntoItem[] = (data ?? []).map((row: any) => ({
      id: String(row.id),
      tipo: row.tipo as TipoMovimientoPuntos,
      puntos: Number(row.puntos) || 0,
      ordenId: row.orden_id ? String(row.orden_id) : null,
      numeroOrden: row.ordenes?.numero ? Number(row.ordenes.numero) : null,
      descripcion: row.descripcion ?? null,
      createdAt: String(row.created_at),
    }));

    return ok({ items, total: count ?? items.length });
  }

  /** Lista el catálogo de recompensas activas ordenadas por costo_puntos ASC, id ASC. */
  async listarRecompensasActivas(): Promise<Result<RecompensaCatalogoItem[]>> {
    const { data, error } = await this.supabase.client
      .from('recompensas')
      .select('*, productos ( nombre, activo )')
      .eq('activa', true)
      .order('costo_puntos', { ascending: true })
      .order('id', { ascending: true });

    if (error) return fail(traducirError(error));

    const items: RecompensaCatalogoItem[] = (data ?? [])
      .filter((row: any) => row.tipo !== 'producto' || row.productos?.activo !== false)
      .map((row: any) => ({
        id: String(row.id),
        tipo: row.tipo as TipoRecompensa,
        producto_id: row.producto_id ? String(row.producto_id) : null,
        descripcion: String(row.descripcion ?? ''),
        costo_puntos: Number(row.costo_puntos) || 0,
        activa: Boolean(row.activa),
        productoNombre: row.productos?.nombre ?? null,
        productoActivo: typeof row.productos?.activo === 'boolean' ? row.productos.activo : null,
      }));

    return ok(items);
  }

  /** Lista todos los canjes del usuario con orden estable (created_at DESC, id DESC). */
  async listarCanjes(userId: string): Promise<Result<CanjeClienteItem[]>> {
    const { data, error } = await this.supabase.client
      .from('canjes')
      .select(`
        id,
        recompensa_id,
        costo_puntos,
        orden_id,
        created_at,
        ordenes ( numero ),
        recompensas (
          descripcion,
          tipo,
          producto_id,
          productos ( nombre )
        )
      `)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (error) return fail(traducirError(error));

    const items: CanjeClienteItem[] = (data ?? []).map((row: any) => ({
      id: String(row.id),
      recompensaId: String(row.recompensa_id),
      recompensaDescripcion: String(row.recompensas?.descripcion ?? 'Recompensa canjeada'),
      recompensaTipo: (row.recompensas?.tipo ?? 'entrada') as TipoRecompensa,
      productoId: row.recompensas?.producto_id ? String(row.recompensas.producto_id) : null,
      productoNombre: row.recompensas?.productos?.nombre ?? null,
      costoPuntos: Number(row.costo_puntos) || 0,
      ordenId: row.orden_id ? String(row.orden_id) : null,
      numeroOrden: row.ordenes?.numero ? Number(row.ordenes.numero) : null,
      createdAt: String(row.created_at),
    }));

    return ok(items);
  }

  /** Ejecuta la RPC canjear_puntos(p_recompensa_id) y devuelve el id del canje creado. */
  async canjearPuntos(recompensaId: string): Promise<Result<string | null>> {
    const { data, error } = await this.supabase.client.rpc('canjear_puntos', {
      p_recompensa_id: recompensaId,
    });

    if (error) return fail(traducirError(error));

    const canjeId = typeof data === 'string' ? data : (data as any)?.id ? String((data as any).id) : null;
    return ok(canjeId);
  }
}