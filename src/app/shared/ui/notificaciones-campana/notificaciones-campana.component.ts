import { Component, inject, signal } from '@angular/core';
import { NotificacionesService } from '../../../core/services/notificaciones.service';
import { AvisosNavegadorService } from '../../../core/services/avisos-navegador.service';
import { Router } from '@angular/router';
import { ToastService } from '../../../core/services/toast.service';
import { Notificacion } from '../../../core/models/database.types';
import { TIPO_NOTIFICACION_ETIQUETAS, TIPOS_NOTIFICACION } from '../../../core/models/constantes';
import { formatearFechaHora } from '../../../core/utils/fechas';

@Component({
  imports: [],
  selector: 'app-notificaciones-campana',
  styleUrl: './notificaciones-campana.component.css',
  templateUrl: './notificaciones-campana.component.html',
})
export class NotificacionesCampanaComponent {
  readonly notifService = inject(NotificacionesService);
  readonly avisosNavegador = inject(AvisosNavegadorService);
  private readonly router = inject(Router);
  private readonly toast = inject(ToastService);

  readonly abierto = signal<boolean>(false);

  togglePanel(): void {
    this.abierto.update((v) => !v);
    if (this.abierto()) {
      this.avisosNavegador.refrescarEstadoPermiso();
    }
  }

  async activarAvisosNavegador(): Promise<void> {
    const estado = await this.avisosNavegador.solicitarPermisoDesdeClic();
    if (estado === 'granted') {
      this.toast.exito('Avisos del navegador activados.');
    } else if (estado === 'denied') {
      this.toast.info('Los avisos están bloqueados en el navegador. Podés habilitarlos desde la configuración del sitio.');
    } else if (estado === 'unsupported') {
      this.toast.info('Tu navegador no soporta notificaciones nativas.');
    }
  }

  etiquetaTipo(n: Notificacion): string {
    return TIPO_NOTIFICACION_ETIQUETAS[n.tipo] ?? 'Aviso';
  }

  formatearFecha(iso: string): string {
    return formatearFechaHora(iso);
  }

  esFuncionCancelada(n: Notificacion): boolean {
    return n.tipo === TIPOS_NOTIFICACION.FUNCION_CANCELADA;
  }

  async marcarTodas(): Promise<void> {
    const res = await this.notifService.marcarTodasLeidas();
    if (!res.ok) {
      this.toast.error(res.error);
    }
  }

  async abrirNotificacion(n: Notificacion): Promise<void> {
    if (!n.leida) {
      await this.notifService.marcarLeida(n.id);
    }

    this.abierto.set(false);

    const datos = n.datos ?? {};

    // RF-CFN-05: función cancelada -> pantalla de reubicación en otra función de la misma película
    if (n.tipo === TIPOS_NOTIFICACION.FUNCION_CANCELADA) {
      const peliculaId = datos['pelicula_id'];
      const funcionCanceladaId = datos['funcion_cancelada_id'] ?? datos['funcion_id'];
      const ordenId = datos['orden_id'];
      const montoAcreditado = datos['monto_acreditado'];

      const targetPeliculaId = typeof peliculaId === 'string' && peliculaId ? peliculaId : 'resolver';
      const queryParams: Record<string, string | number> = {};
      if (typeof funcionCanceladaId === 'string' && funcionCanceladaId) {
        queryParams['funcionCanceladaId'] = funcionCanceladaId;
      }
      if (typeof ordenId === 'string' && ordenId) {
        queryParams['ordenId'] = ordenId;
      }
      if (typeof montoAcreditado === 'number' && montoAcreditado > 0) {
        queryParams['monto'] = montoAcreditado;
      }

      await this.router.navigate(['/cuenta/reubicar', targetPeliculaId], { queryParams });
      return;
    }

    if (n.tipo === TIPOS_NOTIFICACION.VENTA_ABIERTA && typeof datos['pelicula_id'] === 'string' && datos['pelicula_id']) {
      await this.router.navigate(['/pelicula', datos['pelicula_id']]);
      return;
    }

    const funcionId = datos['funcion_id'];
    const ordenId = datos['orden_id'];

    if (typeof funcionId === 'string' && funcionId) {
      await this.router.navigate(['/compra/asientos', funcionId]);
    } else if (typeof ordenId === 'string' && ordenId) {
      await this.router.navigate(['/cuenta/mis-compras']);
    }
  }
}