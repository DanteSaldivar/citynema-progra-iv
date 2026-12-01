import { inject, Injectable } from '@angular/core';
import { redondearMoneda } from './precios.service';
import { SupabaseService } from '../supabase.service';
import { fail, ok, Result } from '../utils/result';
import { traducirError } from '../utils/errores';

export interface MovimientoCreditoItem {
  id: string;
  tipo: string;
  monto: number;
  ordenId: string | null;
  numeroOrden: number | null;
  descripcion: string | null;
  createdAt: string;
}

@Injectable({
  providedIn: 'root',
})
export class CreditosService {
  private readonly supabase = inject(SupabaseService);

  /** Calcula el saldo disponible del usuario sumando los movimientos con signo. */
  async obtenerSaldo(userId: string): Promise<Result<number>> {
    const { data, error } = await this.supabase.client
      .from('creditos_movimientos')
      .select('monto')
      .eq('user_id', userId);

    if (error) {
      return fail(traducirError(error));
    }

    const suma = (data ?? []).reduce((acc, row) => acc + (Number(row.monto) || 0), 0);
    return ok(redondearMoneda(Math.max(0, suma)));
  }

  /**
   * Lista el historial de movimientos de crédito del usuario con orden estable.
   */
  async listarMovimientos(
    userId: string
  ): Promise<{ ok: true; data: MovimientoCreditoItem[] } | { ok: false; error: string }> {
    const { data, error } = await this.supabase.client
      .from('creditos_movimientos')
      .select(`
        id,
        tipo,
        monto,
        orden_id,
        descripcion,
        created_at,
        ordenes ( numero )
      `)
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });

    if (error) {
      return { ok: false, error: traducirError(error) };
    }

    const items: MovimientoCreditoItem[] = (data ?? []).map((row: any) => ({
      id: String(row.id),
      tipo: String(row.tipo),
      monto: Number(row.monto) || 0,
      ordenId: row.orden_id ? String(row.orden_id) : null,
      numeroOrden: row.ordenes?.numero ? Number(row.ordenes.numero) : null,
      descripcion: row.descripcion ?? null,
      createdAt: String(row.created_at),
    }));

    return { ok: true, data: items };
  }
}