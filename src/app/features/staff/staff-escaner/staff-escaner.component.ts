import { Component, ElementRef, inject, OnDestroy, signal, ViewChild } from '@angular/core';
import { BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { ValidacionService } from '../validacion.service';
import { ToastService } from '../../../core/services/toast.service';
import { MODOS_STAFF, ModoStaff, TIPOS_BUTACA } from '../../../core/models/constantes';
import { DetalleEntradaStaff, EvaluacionCandyResult, EvaluacionEntradaResult } from '../../../core/models/staff.models';

@Component({
  imports: [],
  selector: 'app-staff-escaner',
  styleUrl: './staff-escaner.component.css',
  templateUrl: './staff-escaner.component.html',
})
export class StaffEscanerComponent implements OnDestroy {
  private readonly validacionService = inject(ValidacionService);
  private readonly toast = inject(ToastService);

  readonly modos = MODOS_STAFF;
  readonly tipoVip = TIPOS_BUTACA.VIP;

  @ViewChild('videoElement') videoElement?: ElementRef<HTMLVideoElement>;

  readonly modo = signal<ModoStaff>(MODOS_STAFF.ENTRADA);
  readonly codigoManual = signal<string>('');
  readonly procesando = signal<boolean>(false);

  readonly camaraActiva = signal<boolean>(false);
  readonly errorCamara = signal<string | null>(null);

  readonly evaluacionEntrada = signal<EvaluacionEntradaResult | null>(null);
  readonly evaluacionCandy = signal<EvaluacionCandyResult | null>(null);
  readonly resultadoBanner = signal<{
    tipo: 'ok' | 'error' | 'warn';
    mensaje: string;
    submensaje?: string;
  } | null>(null);

  readonly modalConfirmacionFecha = signal<DetalleEntradaStaff | null>(null);
  readonly mensajeModalFecha = signal<string>('');

  private scannerReader: BrowserMultiFormatReader | null = null;
  private scannerControls: IScannerControls | null = null;
  private ultimoCodigoLeido = '';
  private ultimoTimestampLectura = 0;

  ngOnDestroy(): void {
    this.detenerCamara();
  }

  cambiarModo(nuevoModo: ModoStaff): void {
    if (this.modo() === nuevoModo) return;
    this.detenerCamara();
    this.modo.set(nuevoModo);
    this.limpiarEstadoVisual();
  }

  async iniciarCamara(): Promise<void> {
    this.errorCamara.set(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.errorCamara.set(
        'Este navegador o contexto (requiere HTTPS) no permite acceder a la cámara. Usá el ingreso manual.'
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
          void this.procesarCodigo(texto);
        }
      );
    } catch {
      this.camaraActiva.set(false);
      this.errorCamara.set(
        'No se pudo iniciar la cámara (permiso denegado o dispositivo sin cámara). Podés ingresar el código manualmente.'
      );
    }
  }

  detenerCamara(): void {
    try {
      this.scannerControls?.stop();
    } catch {
      // Ignorar errores al liberar stream ya detenido
    }
    this.scannerControls = null;
    this.scannerReader = null;
    this.camaraActiva.set(false);
  }

  onSubmitManual(event: Event): void {
    event.preventDefault();
    const codigo = this.codigoManual().trim();
    if (!codigo || this.procesando()) return;
    void this.procesarCodigo(codigo);
  }

  escanearSiguiente(): void {
    this.limpiarEstadoVisual();
    this.ultimoCodigoLeido = '';
  }

  private limpiarEstadoVisual(): void {
    this.codigoManual.set('');
    this.evaluacionEntrada.set(null);
    this.evaluacionCandy.set(null);
    this.resultadoBanner.set(null);
    this.modalConfirmacionFecha.set(null);
  }

  async procesarCodigo(codigoRaw: string): Promise<void> {
    const codigo = codigoRaw.trim();
    if (!codigo || this.procesando()) return;

    this.procesando.set(true);
    this.resultadoBanner.set(null);
    this.evaluacionEntrada.set(null);
    this.evaluacionCandy.set(null);

    if (this.modo() === MODOS_STAFF.ENTRADA) {
      const res = await this.validacionService.consultarEntradaPorCodigo(codigo);
      this.procesando.set(false);

      if (!res.ok) {
        this.vibrar([120, 60, 120]);
        this.resultadoBanner.set({ tipo: 'error', mensaje: res.error });
        return;
      }

      const ev = res.data;
      this.evaluacionEntrada.set(ev);

      if (ev.estado === 'lista_para_validar') {
        this.vibrar([60]);
        return;
      }

      if (ev.estado === 'requiere_confirmacion_fecha' && ev.detalle) {
        this.vibrar([100, 50, 100]);
        this.mensajeModalFecha.set(ev.advertenciaFecha ?? ev.motivo);
        this.modalConfirmacionFecha.set(ev.detalle);
        return;
      }

      this.vibrar([150, 70, 150]);
      this.resultadoBanner.set({
        tipo: 'error',
        mensaje: ev.motivo,
        submensaje: ev.detalle
          ? `${ev.detalle.peliculaTitulo} · ${ev.detalle.salaNombre} · Butaca ${ev.detalle.butacaEtiqueta}`
          : undefined,
      });
      return;
    }

    // Modo entregar candy
    const resCandy = await this.validacionService.consultarOrdenCandyPorCodigo(codigo);
    this.procesando.set(false);

    if (!resCandy.ok) {
      this.vibrar([120, 60, 120]);
      this.resultadoBanner.set({ tipo: 'error', mensaje: resCandy.error });
      return;
    }

    const evC = resCandy.data;
    this.evaluacionCandy.set(evC);

    if (evC.estado === 'listo_para_entregar') {
      this.vibrar([60]);
      return;
    }

    this.vibrar([150, 70, 150]);
    this.resultadoBanner.set({
      tipo: 'error',
      mensaje: evC.motivo,
    });
  }

  async confirmarIngreso(detalle: DetalleEntradaStaff): Promise<void> {
    if (this.procesando()) return;
    this.procesando.set(true);

    const res = await this.validacionService.confirmarValidacionEntrada(detalle);
    this.procesando.set(false);

    if (!res.ok) {
      this.vibrar([150, 70, 150]);
      this.resultadoBanner.set({ tipo: 'error', mensaje: res.error });
      this.evaluacionEntrada.set(null);
      return;
    }

    this.vibrar([80]);
    this.toast.exito('Entrada validada.');
    this.evaluacionEntrada.set(null);
    this.resultadoBanner.set({
      tipo: 'ok',
      mensaje: `Ingreso habilitado · ${res.data.peliculaTitulo}`,
      submensaje: `${res.data.salaNombre} · Butaca ${res.data.butacaEtiqueta}`,
    });
  }

  cerrarModalFecha(): void {
    this.modalConfirmacionFecha.set(null);
  }

  async confirmarIngresoForzado(detalle: DetalleEntradaStaff): Promise<void> {
    this.modalConfirmacionFecha.set(null);
    await this.confirmarIngreso(detalle);
  }

  async confirmarEntrega(evalCandy: EvaluacionCandyResult): Promise<void> {
    if (this.procesando()) return;
    this.procesando.set(true);

    const res = await this.validacionService.confirmarEntregaCandy(evalCandy);
    this.procesando.set(false);

    if (!res.ok) {
      this.vibrar([150, 70, 150]);
      this.resultadoBanner.set({ tipo: 'error', mensaje: res.error });
      this.evaluacionCandy.set(null);
      return;
    }

    this.vibrar([80]);
    this.toast.exito('Entrega de Candy registrada.');
    this.evaluacionCandy.set(null);
    this.resultadoBanner.set({
      tipo: 'ok',
      mensaje: res.data.motivo,
    });
  }

  private vibrar(patron: number[]): void {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(patron);
    }
  }
}
