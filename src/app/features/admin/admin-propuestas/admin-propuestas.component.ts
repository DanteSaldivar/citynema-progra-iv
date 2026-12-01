import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { ESTADO_PROPUESTA_ETIQUETAS, ESTADOS_PROPUESTA } from '../../../core/models/constantes';
import { EstadoPropuestaPelicula } from '../../../core/models/database.types';
import { ModalService } from '../../../core/services/modal.service';
import { ToastService } from '../../../core/services/toast.service';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { ModalComponent } from '../../../shared/utilidades/modal/modal.component';
import { PropuestaAdminItem, PropuestasService } from '../../propuestas/services/propuesta.service';

@Component({
  imports: [FormsModule, ModalComponent],
  selector: 'app-admin-propuestas',
  styleUrl: './admin-propuestas.component.css',
  templateUrl: './admin-propuestas.component.html',
})
export class AdminPropuestasComponent implements OnInit {
  private readonly propuestasService = inject(PropuestasService);
  private readonly modal = inject(ModalService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly propuestas = signal<PropuestaAdminItem[]>([]);
  readonly filtroEstado = signal<EstadoPropuestaPelicula | 'todas'>('pendiente');
  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly procesandoId = signal<string | null>(null);

  // Modal de detalle / rechazo con motivo opcional
  readonly propuestaDetalle = signal<PropuestaAdminItem | null>(null);
  readonly propuestaARechazar = signal<PropuestaAdminItem | null>(null);
  readonly motivoRechazo = signal<string>('');

  readonly totalPendientes = computed(
    () => this.propuestas().filter((p) => p.estado === ESTADOS_PROPUESTA.PENDIENTE).length
  );

  ngOnInit(): void {
    void this.cargarPropuestas();
  }

  async cargarPropuestas(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    const res = await this.propuestasService.listarAdmin(this.filtroEstado());
    if (res.ok) {
      this.propuestas.set(res.data);
    } else {
      this.errorCarga.set(res.error);
    }

    this.cargando.set(false);
  }

  onFiltroChange(estado: EstadoPropuestaPelicula | 'todas'): void {
    this.filtroEstado.set(estado);
    void this.cargarPropuestas();
  }

  etiquetaEstado(estado: EstadoPropuestaPelicula): string {
    return ESTADO_PROPUESTA_ETIQUETAS[estado] ?? estado;
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }

  verDetalle(p: PropuestaAdminItem): void {
    this.propuestaDetalle.set(p);
  }

  cerrarDetalle(): void {
    this.propuestaDetalle.set(null);
  }

  abrirModalRechazo(p: PropuestaAdminItem): void {
    this.propuestaDetalle.set(null);
    this.motivoRechazo.set('');
    this.propuestaARechazar.set(p);
  }

  cerrarModalRechazo(): void {
    this.propuestaARechazar.set(null);
    this.motivoRechazo.set('');
  }

  /**
   * RF-PRO-04 / RF-PRO-05: Acepta la propuesta y navega a /admin/peliculas
   * enviando título y descripción precargados mediante router state.
   */
  async aceptarPropuesta(p: PropuestaAdminItem): Promise<void> {
    if (this.procesandoId()) return;

    const confirmado = await this.modal.confirmar({
      titulo: 'Aceptar propuesta',
      mensaje: `¿Confirmás aceptar "${p.titulo}"? Se marcará como aceptada, se notificará a ${p.proponente_nombre} y te llevaremos al alta de película con los datos precargados.`,
      textoConfirmar: 'Aceptar y cargar película',
    });

    if (!confirmado) return;

    this.procesandoId.set(p.id);
    this.propuestaDetalle.set(null);

    try {
      const res = await this.propuestasService.aceptarPropuesta(p);
      if (!res.ok) {
        this.toast.error(res.error);
        await this.cargarPropuestas();
        return;
      }

      this.toast.exito('Propuesta aceptada. Completá el alta de la película.');
      await this.router.navigate(['/admin/peliculas'], {
        state: {
          propuestaPrecarga: {
            titulo: p.titulo,
            descripcion: p.descripcion ?? '',
          },
        },
      });
    } finally {
      this.procesandoId.set(null);
    }
  }

  async confirmarRechazo(): Promise<void> {
    const p = this.propuestaARechazar();
    if (!p || this.procesandoId()) return;

    this.procesandoId.set(p.id);

    try {
      const res = await this.propuestasService.rechazarPropuesta(p, this.motivoRechazo());
      if (!res.ok) {
        this.toast.error(res.error);
        await this.cargarPropuestas();
        return;
      }

      this.toast.exito(`Propuesta "${p.titulo}" rechazada y proponente notificado.`);
      this.cerrarModalRechazo();
      await this.cargarPropuestas();
    } finally {
      this.procesandoId.set(null);
    }
  }
}