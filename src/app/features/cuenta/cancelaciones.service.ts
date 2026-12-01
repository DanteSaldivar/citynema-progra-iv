import { Injectable, inject } from '@angular/core';
import { ESTADOS_CANDY, ESTADOS_ORDEN } from '../../core/models/constantes';
import { SupabaseService } from '../../core/supabase.service';
import { OrdenClienteItem } from './mis-compras.service';
import { traducirError } from '../../core/utils/errores';
import { AuthService } from '../../core/auth/auth.service';
import { NotificacionesService } from '../../core/services/notificaciones.service';
import { AuditService } from '../../core/services/audit.service';
import { CuentaService } from './cuenta.service';

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export interface EvaluacionCancelacion {
  elegible: boolean;
  motivoNoElegible: string | null;
  montoACreditar: number;
}

export interface ResultadoCancelacionOrden {
  ordenId: string;
  montoAcreditado: number;
  puntosRevertidos: number;
}

@Injectable({
  providedIn: 'root',
})
export class CancelacionesService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);
  private readonly notificacionesService = inject(NotificacionesService);
  private readonly auditService = inject(AuditService);
  private readonly cuentaService = inject(CuentaService);

  /**
   * Lee `configuracion.horas_limite_cancelacion` (por defecto 2 horas).
   */
  async obtenerHorasLimiteCancelacion(): Promise<number> {
    const { data, error } = await this.supabase.client
      .from('configuracion')
      .select('valor')
      .eq('clave', 'horas_limite_cancelacion')
      .maybeSingle();

    if (error || !data) {
      return 2;
    }

    const num = Number(data.valor);
    return Number.isFinite(num) && num >= 0 ? num : 2;
  }

  /**
   * Evalúa en UI si una orden es elegible para cancelación voluntaria.
   * La autoridad final es la función SQL `cancelar_orden`.
   */
  evaluarElegibilidad(
    orden: OrdenClienteItem,
    estaAutenticado: boolean,
    horasLimite: number
  ): EvaluacionCancelacion {
    const montoACreditar = Number((orden.total + orden.creditoAplicado).toFixed(2));

    if (!estaAutenticado) {
      return {
        elegible: false,
        motivoNoElegible:
          'Las compras como invitado (anónimo) no pueden cancelarse porque no tienen una cuenta donde acreditar el saldo.',
        montoACreditar,
      };
    }

    if (orden.estado !== ESTADOS_ORDEN.PAGADA) {
      return {
        elegible: false,
        motivoNoElegible:
          orden.estado === ESTADOS_ORDEN.CANCELADA
            ? 'Esta orden ya fue cancelada.'
            : `La orden está en estado "${orden.estado}".`,
        montoACreditar,
      };
    }

    if (orden.tieneEntradasUsadas) {
      return {
        elegible: false,
        motivoNoElegible: 'No se puede cancelar porque al menos una entrada ya fue utilizada.',
        montoACreditar,
      };
    }

    if (orden.tieneCandy && orden.candyEstado === ESTADOS_CANDY.ENTREGADO) {
      return {
        elegible: false,
        motivoNoElegible: 'No se puede cancelar porque el pedido de Candy Bar ya fue entregado.',
        montoACreditar,
      };
    }

    if (!orden.funcionInicio) {
      return {
        elegible: false,
        motivoNoElegible: 'No se pudo verificar el horario de la función.',
        montoACreditar,
      };
    }

    const inicioMs = new Date(orden.funcionInicio).getTime();
    const limiteMs = horasLimite * 60 * 60 * 1000;
    if (inicioMs - Date.now() <= limiteMs) {
      return {
        elegible: false,
        motivoNoElegible: `Solo se puede cancelar hasta ${horasLimite} h antes del inicio de la función.`,
        montoACreditar,
      };
    }

    return {
      elegible: true,
      motivoNoElegible: null,
      montoACreditar,
    };
  }

  /**
   * Ejecuta la cancelación transaccional en Postgres mediante `supabase.rpc('cancelar_orden', { p_orden_id })`
   * y consulta el movimiento de puntos revertidos para informarlo al usuario.
   */
  async cancelarOrden(orden: OrdenClienteItem): Promise<Result<ResultadoCancelacionOrden>> {
    const { data, error } = await this.supabase.client.rpc('cancelar_orden', {
      p_orden_id: orden.id,
    });

    if (error) {
      return { ok: false, error: traducirError(error) };
    }

    const payload = (data ?? {}) as Record<string, unknown>;
    const montoAcreditado = Number(
      payload['monto_acreditado'] ?? orden.total + orden.creditoAplicado
    );

    let puntosRevertidos = Math.abs(Number(payload['puntos_revertidos'] ?? 0));
    if (!puntosRevertidos) {
      const { data: movAjuste } = await this.supabase.client
        .from('puntos_movimientos')
        .select('puntos')
        .eq('orden_id', orden.id)
        .lt('puntos', 0)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();

      puntosRevertidos = Math.abs(Number(movAjuste?.puntos) || 0);
    }

    try {
      await this.auditService.registrar({
        accion: 'cancelar_orden',
        entidad: 'ordenes',
        entidad_id: orden.id,
        datos_despues: {
          monto: montoAcreditado,
          puntos_revertidos: puntosRevertidos,
        },
      });
    } catch {
      // Si falla el registro de auditoría, no se revierte ni se muestra error al usuario.
    }

    await this.cuentaService.refrescarSaldos();

    const userId = this.auth.perfil()?.id;
    if (userId) {
      // La notificación la inserta la RPC cancelar_orden; refrescamos la campanita al instante
      await this.notificacionesService.cargarInicial(userId);
    }

    /// Al marcar las entradas como 'cancelada' dentro de la RPC cancelar_orden,
    // Postgres emite el evento UPDATE por Realtime sobre `entradas`.
    // Por RLS (lista_espera_propia), la sesión del usuario que cancela no puede modificar
    // filas de lista_espera de terceros: cada sesión en espera escucha ese evento y ejecuta
    // WaitlistService.reclamarTurno() sobre su propia fila.

    return {
      ok: true,
      data: {
        ordenId: orden.id,
        montoAcreditado,
        puntosRevertidos,
      },
    };
  }
}