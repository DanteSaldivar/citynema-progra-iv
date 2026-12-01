import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { TIPOS_NOTIFICACION, TIPOS_RECOMPENSA, TIPO_RECOMPENSA_ETIQUETAS, } from '../../../core/models/constantes';
import { ConfiguracionService } from '../../../core/services/configuracion.service';
import { NotificacionesService } from '../../../core/services/notificaciones.service';
import { CanjeClienteItem, MovimientoPuntoItem, PuntosService, RecompensaCatalogoItem, } from '../../../core/services/puntos.service';
import { ToastService } from '../../../core/services/toast.service';
import { formatearFechaHora } from '../../../core/utils/fechas';

@Component({
  imports: [RouterLink],
  selector: 'app-mis-puntos',
  styleUrl: './mis-puntos.component.css',
  templateUrl: './mis-puntos.component.html',
})
export class MisPuntosComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly puntosService = inject(PuntosService);
  private readonly configService = inject(ConfiguracionService);
  private readonly notificacionesService = inject(NotificacionesService);
  private readonly toast = inject(ToastService);

  readonly Math = Math;
  readonly tiposRecompensa = TIPOS_RECOMPENSA;
  readonly etiquetasTipo = TIPO_RECOMPENSA_ETIQUETAS;
  readonly tamanioPaginaMovs = 10;

  readonly cargando = signal(true);
  readonly errorCarga = signal<string | null>(null);
  readonly saldoPuntos = signal(0);
  readonly catalogo = signal<RecompensaCatalogoItem[]>([]);
  readonly canjes = signal<CanjeClienteItem[]>([]);
  readonly movimientos = signal<MovimientoPuntoItem[]>([]);
  readonly totalMovs = signal(0);
  readonly paginaMovs = signal(1);

  readonly recompensaACanjear = signal<RecompensaCatalogoItem | null>(null);
  readonly canjeando = signal(false);

  readonly puntosPorPeso = computed(() => {
    const val = Number(this.configService.get('puntos_por_peso', 1));
    return Number.isFinite(val) && val > 0 ? val : 1;
  });

  readonly valesPendientes = computed(() => this.canjes().filter((c) => !c.ordenId));

  readonly totalPaginasMovs = computed(() =>
    Math.max(1, Math.ceil(this.totalMovs() / this.tamanioPaginaMovs))
  );

  ngOnInit(): void {
    void this.cargarTodo();
  }

  async cargarTodo(): Promise<void> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      this.cargando.set(false);
      this.errorCarga.set('Tenés que iniciar sesión para ver tus puntos y canjes.');
      return;
    }

    this.cargando.set(true);
    this.errorCarga.set(null);

    await this.configService.cargar();

    const [resSaldo, resCatalogo, resCanjes, resMovs] = await Promise.all([
      this.puntosService.obtenerSaldo(userId),
      this.puntosService.listarRecompensasActivas(),
      this.puntosService.listarCanjes(userId),
      this.puntosService.listarMovimientos(userId, this.paginaMovs(), this.tamanioPaginaMovs),
    ]);

    this.cargando.set(false);

    if (!resSaldo.ok) {
      this.errorCarga.set(resSaldo.error);
      return;
    }

    this.saldoPuntos.set(resSaldo.data);
    if (resCatalogo.ok) this.catalogo.set(resCatalogo.data);
    if (resCanjes.ok) this.canjes.set(resCanjes.data);
    if (resMovs.ok) {
      this.movimientos.set(resMovs.data.items);
      this.totalMovs.set(resMovs.data.total);
    }
  }

  cambiarPaginaMovs(nueva: number): void {
    if (nueva < 1 || nueva > this.totalPaginasMovs()) return;
    this.paginaMovs.set(nueva);
    void this.cargarTodo();
  }

  abrirModalCanje(rec: RecompensaCatalogoItem): void {
    if (this.canjeando() || this.saldoPuntos() < rec.costo_puntos) return;
    this.recompensaACanjear.set(rec);
  }

  cerrarModalCanje(): void {
    if (this.canjeando()) return;
    this.recompensaACanjear.set(null);
  }

  async confirmarCanje(): Promise<void> {
    const rec = this.recompensaACanjear();
    const userId = this.auth.perfil()?.id;
    if (!rec || !userId || this.canjeando()) return;

    this.canjeando.set(true);
    const res = await this.puntosService.canjearPuntos(rec.id);
    this.canjeando.set(false);

    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    this.recompensaACanjear.set(null);
    this.toast.exito(`Canjeaste "${rec.descripcion}". Ya tenés tu vale disponible para usar en el checkout.`);

    // La RPC canjear_puntos no inserta notificación; creamos el aviso tipo 'general' y refrescamos campanita
    await this.notificacionesService.crearNotificacionPropia(
      TIPOS_NOTIFICACION.GENERAL,
      `Canjeaste ${rec.costo_puntos} puntos por "${rec.descripcion}". Tu vale está listo para usar en el checkout.`,
      {
        recompensa_id: rec.id,
        canje_id: res.data ?? null,
        costo_puntos: rec.costo_puntos,
      }
    );
    await this.notificacionesService.cargarInicial(userId);

    await this.cargarTodo();
  }

  etiquetaTipoMovimiento(tipo: string): string {
    switch (tipo) {
      case 'acumulacion':
        return 'Puntos ganados por compra';
      case 'canje':
        return 'Canje de recompensa';
      case 'ajuste':
        return 'Ajuste por cancelación';
      default:
        return tipo;
    }
  }

  formatearFechaAR(iso: string): string {
    return formatearFechaHora(iso);
  }
}
