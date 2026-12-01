import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { AuthService } from '../../../core/auth/auth.service';
import { MisComprasService, OrdenClienteItem } from '../mis-compras.service';
import { CreditosService, MovimientoCreditoItem } from '../../../core/services/creditos.service';
import { PuntosService } from '../../../core/services/puntos.service';
import { ComprobantePdfService } from '../../compra/comprobante-pdf.service';
import { ToastService } from '../../../core/services/toast.service';
import { ESTADOS_CANDY, ESTADOS_ENTRADA, ESTADOS_ORDEN } from '../../../core/models/constantes';
import { formatearFechaHora } from '../../../core/utils/fechas';
import { CurrencyPipe, UpperCasePipe } from '@angular/common';
import { CancelacionesService, EvaluacionCancelacion } from '../cancelaciones.service';
import { RouterLink } from '@angular/router';

@Component({
  imports: [CurrencyPipe, UpperCasePipe, RouterLink],
  selector: 'app-mis-compras',
  styleUrl: './mis-compras.component.css',
  templateUrl: './mis-compras.component.html',
})
export class MisComprasComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly misComprasService = inject(MisComprasService);
  private readonly cancelacionesService = inject(CancelacionesService);
  private readonly creditosService = inject(CreditosService);
  private readonly puntosService = inject(PuntosService);
  private readonly comprobantePdf = inject(ComprobantePdfService);
  private readonly toast = inject(ToastService);

  readonly estadosOrden = ESTADOS_ORDEN;
  readonly estadosCandy = ESTADOS_CANDY;
  readonly tamanioPagina = 8;

  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly ordenes = signal<OrdenClienteItem[]>([]);
  readonly totalOrdenes = signal<number>(0);
  readonly pagina = signal<number>(1);
  readonly ordenExpandidaId = signal<string | null>(null);
  readonly descargandoOrdenId = signal<string | null>(null);
  readonly horasLimiteCancelacion = signal<number>(2);

  readonly ordenACancelar = signal<OrdenClienteItem | null>(null);
  readonly cancelandoOrdenId = signal<string | null>(null);

  readonly saldoCredito = signal<number>(0);
  readonly saldoPuntos = signal<number>(0);
  readonly mostrarHistorialCredito = signal<boolean>(false);
  readonly cargandoCredito = signal<boolean>(false);
  readonly movimientosCredito = signal<MovimientoCreditoItem[]>([]);

  readonly totalPaginas = computed(() =>
    Math.max(1, Math.ceil(this.totalOrdenes() / this.tamanioPagina))
  );

  ngOnInit(): void {
    void this.cargarTodo();
  }

  async cargarTodo(): Promise<void> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      this.cargando.set(false);
      this.errorCarga.set(
        'Tenés que iniciar sesión para ver tus compras. Las compras realizadas como invitado (anónimo) no tienen cuenta asociada ni permiten cancelación.'
      );
      return;
    }

    this.cargando.set(true);
    this.cargandoCredito.set(true);
    this.errorCarga.set(null);

    const [resOrdenes, resSaldoCred, resMovsCred, resSaldoPts, horasLimite] = await Promise.all([
      this.misComprasService.listarMisOrdenes(userId, this.pagina(), this.tamanioPagina),
      this.creditosService.obtenerSaldo(userId),
      this.creditosService.listarMovimientos(userId),
      this.puntosService.obtenerSaldo(userId),
      this.cancelacionesService.obtenerHorasLimiteCancelacion(),
    ]);

    this.cargando.set(false);
    this.cargandoCredito.set(false);
    this.horasLimiteCancelacion.set(horasLimite);

    if (!resOrdenes.ok) {
      this.errorCarga.set(resOrdenes.error);
      return;
    }

    this.ordenes.set(resOrdenes.data.items);
    this.totalOrdenes.set(resOrdenes.data.total);

    if (resSaldoCred.ok) this.saldoCredito.set(resSaldoCred.data);
    if (resMovsCred.ok) this.movimientosCredito.set(resMovsCred.data);
    if (resSaldoPts.ok) this.saldoPuntos.set(resSaldoPts.data);
  }

  cambiarPagina(nuevaPagina: number): void {
    if (nuevaPagina < 1 || nuevaPagina > this.totalPaginas()) return;
    this.pagina.set(nuevaPagina);
    void this.cargarTodo();
  }

  toggleDetalle(ordenId: string): void {
    this.ordenExpandidaId.update((actual) => (actual === ordenId ? null : ordenId));
  }

  evaluarCancelacion(orden: OrdenClienteItem): EvaluacionCancelacion {
    return this.cancelacionesService.evaluarElegibilidad(
      orden,
      this.auth.estaAutenticado(),
      this.horasLimiteCancelacion()
    );
  }

  solicitarCancelacion(orden: OrdenClienteItem): void {
    const evalCanc = this.evaluarCancelacion(orden);
    if (!evalCanc.elegible || this.cancelandoOrdenId()) return;
    this.ordenACancelar.set(orden);
  }

  cerrarModalCancelacion(): void {
    if (this.cancelandoOrdenId()) return;
    this.ordenACancelar.set(null);
  }

  async confirmarCancelacion(): Promise<void> {
    const orden = this.ordenACancelar();
    if (!orden || this.cancelandoOrdenId()) return;

    this.cancelandoOrdenId.set(orden.id);
    const res = await this.cancelacionesService.cancelarOrden(orden);
    this.cancelandoOrdenId.set(null);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.ordenACancelar.set(null);
    const detallePts =
      res.data.puntosRevertidos > 0
        ? ` y se revirtieron ${res.data.puntosRevertidos} puntos`
        : '';
    this.toast.exito(
      `Orden cancelada. Se acreditaron $${res.data.montoAcreditado.toFixed(2)} en tu cuenta${detallePts}.`
    );

    await this.cargarTodo();
  }

  async descargarPdf(orden: OrdenClienteItem): Promise<void> {
    if (this.descargandoOrdenId()) return;
    this.descargandoOrdenId.set(orden.id);

    try {
      await this.comprobantePdf.descargarComprobantePorOrdenId(orden.id);
    } catch {
      this.toast.error('No se pudo generar el comprobante PDF.');
    } finally {
      this.descargandoOrdenId.set(null);
    }
  }

  etiquetaEstadoOrden(orden: OrdenClienteItem): string {
    if (orden.estado === ESTADOS_ORDEN.CANCELADA) return 'Cancelada';
    if (orden.estado === ESTADOS_ORDEN.PAGADA) {
      return orden.tieneEntradasUsadas ? 'Pagada · Con entradas usadas' : 'Pagada';
    }
    return orden.estado;
  }

  etiquetaEstadoEntrada(estado: string): string {
    if (estado === ESTADOS_ENTRADA.USADA) return 'Usada';
    if (estado === ESTADOS_ENTRADA.CANCELADA) return 'Cancelada';
    return 'Válida';
  }

  etiquetaOrigenCredito(tipo: string): string {
    switch (tipo) {
      case 'acreditacion':
        return 'Reembolso por cancelación';
      case 'uso':
        return 'Aplicado en compra';
      case 'ajuste':
        return 'Ajuste administrativo';
      default:
        return tipo;
    }
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }
}
