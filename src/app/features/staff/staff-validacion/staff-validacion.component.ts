import { CommonModule } from '@angular/common';
import { Component, ElementRef, OnDestroy, ViewChild, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { MODOS_STAFF, ModoStaff, TIPOS_BUTACA } from '../../../core/models/constantes';
import { ToastService } from '../../../core/services/toast.service';
import { DetalleEntradaStaff, EvaluacionCandyResult, EvaluacionEntradaResult, } from '../../../core/models/staff.models';
import { ValidacionService, } from '../validacion.service';

@Component({
  imports: [CommonModule, FormsModule],
  selector: 'app-staff-validacion.component',
  styleUrl: './staff-validacion.component.css',
  templateUrl: './staff-validacion.component.html',
})
export class StaffValidacionComponent implements OnDestroy {
  private readonly validacionService = inject(ValidacionService);
  private readonly toast = inject(ToastService);

  readonly modos = MODOS_STAFF;
  readonly tipoVip = TIPOS_BUTACA.VIP;

  @ViewChild('videoElement') videoElement?: ElementRef<HTMLVideoElement>;

  tipo = signal<ModoStaff>(MODOS_STAFF.ENTRADA);
  codigoManual = '';

  procesando = signal(false);
  resultadoExito = signal(false);
  mensajeExito = signal<string>('');
  mensajeError = signal<string | null>(null);

  camaraActiva = signal(false);
  errorCamara = signal<string | null>(null);

  evaluacionEntrada = signal<EvaluacionEntradaResult | null>(null);
  evaluacionCandy = signal<EvaluacionCandyResult | null>(null);

  modalConfirmacionFecha = signal<DetalleEntradaStaff | null>(null);
  mensajeModalFecha = signal<string>('');

  private scannerReader: BrowserMultiFormatReader | null = null;
  private scannerControls: IScannerControls | null = null;
  private ultimoCodigoLeido = '';
  private ultimoTimestampLectura = 0;

  ngOnDestroy(): void {
    this.detenerCamara();
  }

  cambiarModo(nuevoModo: ModoStaff): void {
    if (this.tipo() === nuevoModo) return;
    this.detenerCamara();
    this.tipo.set(nuevoModo);
    this.limpiarEstado();
  }

  async iniciarCamara(): Promise<void> {
    this.errorCamara.set(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.errorCamara.set(
        'No se puede acceder a la cámara en este navegador o contexto (requiere HTTPS). Usá el ingreso manual.'
      );
      return;
    }

    try {
      this.camaraActiva.set(true);
      await Promise.resolve();

      const video = this.videoElement?.nativeElement;
      if (!video) {
        this.camaraActiva.set(false);
        return;
      }

      this.scannerReader = new BrowserMultiFormatReader();
      this.scannerControls = await this.scannerReader.decodeFromConstraints(
        {
          video: {
            facingMode: { ideal: 'environment' },
          },
        },
        video,
        (result) => {
          if (!result) return;
          const texto = result.getText().trim();
          const ahora = Date.now();
          if (texto === this.ultimoCodigoLeido && ahora - this.ultimoTimestampLectura < 2500) {
            return;
          }
          this.ultimoCodigoLeido = texto;
          this.ultimoTimestampLectura = ahora;
          this.codigoManual = texto;
          void this.validarCodigo();
        }
      );
    } catch {
      this.camaraActiva.set(false);
      this.errorCamara.set(
        'Permiso denegado o dispositivo sin cámara disponible. Podés continuar con el ingreso manual.'
      );
    }
  }

  detenerCamara(): void {
    try {
      this.scannerControls?.stop();
    } catch {
      // Ignorar si ya estaba detenido
    }
    this.scannerControls = null;
    this.scannerReader = null;
    this.camaraActiva.set(false);
  }

  escanearSiguiente(): void {
    this.limpiarEstado();
    this.ultimoCodigoLeido = '';
  }

  private limpiarEstado(): void {
    this.codigoManual = '';
    this.resultadoExito.set(false);
    this.mensajeExito.set('');
    this.mensajeError.set(null);
    this.evaluacionEntrada.set(null);
    this.evaluacionCandy.set(null);
    this.modalConfirmacionFecha.set(null);
  }

  async validarCodigo(): Promise<void> {
    const codigo = this.codigoManual.trim();
    if (!codigo || this.procesando()) return;

    this.procesando.set(true);
    this.resultadoExito.set(false);
    this.mensajeExito.set('');
    this.mensajeError.set(null);
    this.evaluacionEntrada.set(null);
    this.evaluacionCandy.set(null);

    try {
      if (this.tipo() === MODOS_STAFF.ENTRADA) {
        const res = await this.validacionService.consultarEntradaPorCodigo(codigo);
        if (!res.ok) {
          this.vibrar([150, 70, 150]);
          this.mensajeError.set(res.error);
          return;
        }

        const ev = res.data;
        this.evaluacionEntrada.set(ev);

        if (ev.estado === 'lista_para_validar' && ev.detalle) {
          // Validación directa en 1 paso cuando la función es hoy y sigue vigente
          await this.ejecutarValidacionEntrada(ev.detalle);
          return;
        }

        if (ev.estado === 'requiere_confirmacion_fecha' && ev.detalle) {
          // DECISIÓN PROPIA: advertir y pedir confirmación si la función es de otro día o ya terminó
          this.vibrar([100, 50, 100]);
          this.mensajeModalFecha.set(ev.advertenciaFecha ?? ev.motivo);
          this.modalConfirmacionFecha.set(ev.detalle);
          return;
        }

        // Rechazo (ya usada, cancelada, orden cancelada, función cancelada o inexistente)
        this.vibrar([150, 70, 150]);
        this.mensajeError.set(ev.motivo);
        return;
      }

      // Modo Candy Bar: muestra detalle de productos/combos antes de confirmar entrega
      const resCandy = await this.validacionService.consultarOrdenCandyPorCodigo(codigo);
      if (!resCandy.ok) {
        this.vibrar([150, 70, 150]);
        this.mensajeError.set(resCandy.error);
        return;
      }

      const evC = resCandy.data;
      this.evaluacionCandy.set(evC);

      if (evC.estado !== 'listo_para_entregar') {
        this.vibrar([150, 70, 150]);
        this.mensajeError.set(evC.motivo);
      } else {
        this.vibrar([60]);
      }
    } finally {
      this.procesando.set(false);
    }
  }

  private async ejecutarValidacionEntrada(detalle: DetalleEntradaStaff): Promise<void> {
    const resConfirm = await this.validacionService.confirmarValidacionEntrada(detalle);
    if (!resConfirm.ok) {
      this.vibrar([150, 70, 150]);
      this.mensajeError.set(resConfirm.error);
      return;
    }

    this.vibrar([80]);
    this.evaluacionEntrada.update((prev) =>
      prev ? { ...prev, detalle: resConfirm.data } : null
    );
    this.resultadoExito.set(true);
    this.mensajeExito.set('Entrada validada y marcada como usada.');
    this.codigoManual = '';
    this.toast.exito('Entrada validada.');
  }

  cerrarModalFecha(): void {
    this.modalConfirmacionFecha.set(null);
  }

  async confirmarIngresoForzado(detalle: DetalleEntradaStaff): Promise<void> {
    this.modalConfirmacionFecha.set(null);
    if (this.procesando()) return;
    this.procesando.set(true);
    try {
      await this.ejecutarValidacionEntrada(detalle);
    } finally {
      this.procesando.set(false);
    }
  }

  async confirmarEntregaCandy(evCandy: EvaluacionCandyResult): Promise<void> {
    if (this.procesando()) return;
    this.procesando.set(true);
    this.mensajeError.set(null);

    try {
      const res = await this.validacionService.confirmarEntregaCandy(evCandy);
      if (!res.ok) {
        this.vibrar([150, 70, 150]);
        this.mensajeError.set(res.error);
        return;
      }

      this.vibrar([80]);
      this.evaluacionCandy.set(res.data);
      this.resultadoExito.set(true);
      this.mensajeExito.set(res.data.motivo);
      this.codigoManual = '';
      this.toast.exito('Entrega de Candy registrada.');
    } finally {
      this.procesando.set(false);
    }
  }

  private vibrar(patron: number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(patron);
    }
  }
}