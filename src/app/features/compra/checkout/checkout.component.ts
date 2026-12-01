import { CurrencyPipe, UpperCasePipe } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal } from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../../core/auth/auth.service';
import { CLASIFICACIONES, METODOS_PAGO, METODOS_PAGO_OPCIONES, MetodoPago, TIPOS_BUTACA, TIPOS_RECOMPENSA } from '../../../core/models/constantes';
import { Funcion, Pelicula } from '../../../core/models/database.types';
import { ContextoCuponCalculo, ContextoUsuarioCalculo, ContextoValeCalculo, DesgloseCalculoTotal, ItemCandyCalculo } from '../../../core/models/precios.models';
import { CreditosService } from '../../../core/services/creditos.service';
import { CuponesService } from '../../../core/services/cupones.service';
import { PreciosService, redondearMoneda } from '../../../core/services/precios.service';
import { CanjeClienteItem, PuntosService } from '../../../core/services/puntos.service';
import { ToastService } from '../../../core/services/toast.service';
import { SupabaseService } from '../../../core/supabase.service';
import { edadEn, fechaYMDAR, formatearFechaHora } from '../../../core/utils/fechas';
import { FechaHoraSelectComponent } from '../../../shared/ui/fecha-hora-select/fecha-hora-select.component';
import { CarritoService } from '../carrito.service';
import { ComprasService } from '../compras.service';

export interface FuncionConSala extends Funcion {
  salas?: { nombre: string } | null;
}

@Component({
  selector: 'app-checkout',
  standalone: true,
  imports: [CurrencyPipe, UpperCasePipe, ReactiveFormsModule, RouterLink, FechaHoraSelectComponent],
  templateUrl: './checkout.component.html',
  styleUrl: './checkout.component.css',
})
export class CheckoutComponent implements OnInit {
  readonly carrito = inject(CarritoService);
  readonly auth = inject(AuthService);
  readonly comprasService = inject(ComprasService);
  private readonly preciosService = inject(PreciosService);
  private readonly cuponesService = inject(CuponesService);
  private readonly creditosService = inject(CreditosService);
  private readonly puntosService = inject(PuntosService);
  private readonly supabase = inject(SupabaseService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);

  readonly tipoButacaVip = TIPOS_BUTACA.VIP;
  readonly tiposRecompensa = TIPOS_RECOMPENSA;
  readonly opcionesMetodoPago = METODOS_PAGO_OPCIONES;
  readonly hoyDate = new Date();
  readonly fechaMinimaNacimiento = new Date(1920, 0, 1);

  readonly cargando = signal<boolean>(true);
  readonly errorCarga = signal<string | null>(null);
  readonly mensajeError = signal<string | null>(null);
  readonly funcion = signal<FuncionConSala | null>(null);
  readonly pelicula = signal<Pelicula | null>(null);

  readonly usuarioContexto = signal<ContextoUsuarioCalculo | null>(null);
  readonly valesDisponibles = signal<CanjeClienteItem[]>([]);
  readonly valeSeleccionadoId = signal<string | null>(null);

  readonly cuponContexto = signal<ContextoCuponCalculo | null>(null);
  readonly codigoCuponInput = signal<string>('');
  readonly validandoCupon = signal<boolean>(false);
  readonly errorCuponUI = signal<string | null>(null);

  readonly saldoCredito = signal<number>(0);
  readonly usarCredito = signal<boolean>(false);
  readonly creditoSolicitado = signal<number>(0);

  readonly metodoPago = signal<MetodoPago>(METODOS_PAGO_OPCIONES[0]?.valor ?? METODOS_PAGO.TARJETA_CREDITO);
  readonly fechaNacimientoInvitado = signal<string>('');
  readonly modalBloqueoEdad = signal<boolean>(false);

  readonly emailInvitado = signal<string>('');
  readonly emailTocado = signal<boolean>(false);

  readonly emailInvitadoValido = computed<boolean>(() => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.emailInvitado().trim()));

  readonly valeContexto = computed<ContextoValeCalculo | null>(() => {
    const id = this.valeSeleccionadoId();
    if (!id) return null;
    const v = this.valesDisponibles().find((item) => item.id === id);
    if (!v) return null;
    return {
      canjeId: v.id,
      recompensaId: v.recompensaId,
      descripcion: v.recompensaDescripcion,
      tipo: v.recompensaTipo,
      productoId: v.productoId,
      productoNombre: v.productoNombre,
    };
  });

  readonly itemsCandyCalculo = computed<ItemCandyCalculo[]>(() =>
    this.carrito.itemsCandy().map((item) => ({
      id: item.id,
      nombre: item.nombre,
      cantidad: item.cantidad,
      precioUnitario: item.precioUnitario,
      esCombo: item.tipo === 'combo',
      incluyeEntradas: item.incluyeEntradas,
    }))
  );

  readonly desglose = computed<DesgloseCalculoTotal>(() => {
    const fn = this.funcion();
    const peli = this.pelicula();
    if (!fn || !peli) {
      return this.preciosService.calcularTotal({
        funcion: { precio_base: 0 },
        butacas: [],
        pelicula: { fecha_estreno: '2099-01-01', preventa_habilitada: false, preventa_dias: 0, preventa_pct: 0 },
        itemsCandy: [],
      });
    }

    return this.preciosService.calcularTotal({
      funcion: fn,
      butacas: this.carrito.butacas(),
      pelicula: peli,
      itemsCandy: this.itemsCandyCalculo(),
      valeContexto: this.valeContexto(),
      cuponContexto: this.cuponContexto(),
      saldoCreditoDisponible: this.saldoCredito(),
      creditoSolicitado: this.usarCredito() ? this.creditoSolicitado() : 0,
      metodoPagoSeleccionado: this.metodoPago(),
      usuario: this.usuarioContexto(),
    });
  });

  readonly resumenButacas = computed(() => {
    const d = this.desglose();
    let estandarCant = 0;
    let estandarSub = 0;
    let vipCant = 0;
    let vipSub = 0;

    for (const item of d.detalleButacas) {
      const precioAntesVale = redondearMoneda(Math.max(0, item.precioConRecargoVip - item.descuentoPreventa));
      if (item.tipo === TIPOS_BUTACA.VIP) {
        vipCant++;
        vipSub = redondearMoneda(vipSub + precioAntesVale);
      } else {
        estandarCant++;
        estandarSub = redondearMoneda(estandarSub + precioAntesVale);
      }
    }

    return {
      estandar: { cantidad: estandarCant, subtotal: estandarSub },
      vip: { cantidad: vipCant, subtotal: vipSub },
    };
  });

  readonly maximoCreditoAplicable = computed(() => redondearMoneda(Math.min(this.saldoCredito(), this.desglose().totalTrasCupon)));
  readonly esPeliculaMas18 = computed<boolean>(() => (this.pelicula()?.clasificacion ?? '').toLowerCase() === CLASIFICACIONES.MAS_18);
  readonly edadMinimaRequerida = computed<number>(() => {
    const clasif = String(this.pelicula()?.clasificacion ?? '').trim().toLowerCase();
    if (clasif === '18' || clasif === String(CLASIFICACIONES.MAS_18).toLowerCase()) {
      return 18;
    }
    if (clasif === '13' || clasif === '+13' || clasif === 'pg-13') {
      return 13;
    }
    return 0;
  });

  readonly puedeConfirmar = computed<boolean>(() => {
    if (this.comprasService.confirmando()) return false;
    if (this.desglose().compraBloqueadaPorPreventa) return false;
    if (this.desglose().detalleButacas.length === 0) return false;

    if (!this.usuarioContexto()) {
      if (!this.emailInvitadoValido()) return false;
      if (this.edadMinimaRequerida() > 0 && !this.fechaNacimientoInvitado()) return false;
    }

    return true;
  });

  constructor() {
    effect(() => {
      if (this.carrito.expiraHoldIso() !== null && this.carrito.segundosRestantes() === 0) {
        this.toast.error('El tiempo de reserva de tus butacas expiró.');
        void this.router.navigate(['/pelicula', this.carrito.peliculaId() || '']);
      }
    });
  }

  ngOnInit(): void {
    void this.inicializarCheckout();
  }

  async inicializarCheckout(): Promise<void> {
    this.cargando.set(true);
    this.errorCarga.set(null);

    if (this.carrito.butacas().length === 0) {
      const rehid = await this.carrito.rehidratarYValidarHold();
      if (!rehid.ok) {
        this.errorCarga.set(rehid.motivo);
        this.cargando.set(false);
        return;
      }
    }

    const funcionId = this.carrito.funcionId();
    if (!funcionId || this.carrito.butacas().length === 0) {
      this.cargando.set(false);
      return;
    }

    const { data: fnData, error: errFn } = await this.supabase.client.from('funciones').select('*, salas(nombre)').eq('id', funcionId).single();
    if (errFn || !fnData) {
      this.errorCarga.set('No se pudieron cargar los datos de la función.');
      this.cargando.set(false);
      return;
    }

    const funcionTipada = fnData as FuncionConSala;
    this.funcion.set(funcionTipada);
    this.carrito.peliculaId.set(funcionTipada.pelicula_id);

    const { data: peliData, error: errPeli } = await this.supabase.client.from('peliculas').select('*').eq('id', funcionTipada.pelicula_id).single();
    if (errPeli || !peliData) {
      this.errorCarga.set('No se pudieron cargar los datos de la película.');
      this.cargando.set(false);
      return;
    }

    this.pelicula.set(peliData as Pelicula);

    const perfil = this.auth.perfil();
    if (perfil) {
      const [{ count: ordenesPrevias }, resSaldo, resCanjes] = await Promise.all([
        this.supabase.client.from('ordenes').select('*', { count: 'exact', head: true }).eq('user_id', perfil.id).eq('estado', 'pagada'),
        this.creditosService.obtenerSaldo(perfil.id),
        this.puntosService.listarCanjes(perfil.id),
      ]);

      const ctxUsuario: ContextoUsuarioCalculo = {
        userId: perfil.id,
        fechaNacimiento: perfil.fecha_nacimiento,
        tieneOrdenesPagadasPrevias: (ordenesPrevias ?? 0) > 0,
      };
      this.usuarioContexto.set(ctxUsuario);

      if (resSaldo.ok) this.saldoCredito.set(resSaldo.data);
      if (resSaldo.ok) {
        this.saldoCredito.set(resSaldo.data);
        if (resSaldo.data > 0 && this.carrito.consumirPrecargaCreditoReubicacion()) {
          this.usarCredito.set(true);
          this.creditoSolicitado.set(this.maximoCreditoAplicable());
        }
      }

      const resAuto = await this.cuponesService.obtenerCuponPrimeraCompraAutomatico(ctxUsuario);
      if (resAuto.ok && resAuto.data) {
        this.cuponContexto.set(resAuto.data);
      }
    }

    this.cargando.set(false);
  }

  seleccionarVale(canjeId: string | null): void {
    this.valeSeleccionadoId.set(canjeId || null);
    if (this.usarCredito()) {
      this.creditoSolicitado.set(this.maximoCreditoAplicable());
    }
  }

  alCambiarFechaNacimientoInvitado(fecha: Date): void {
    this.fechaNacimientoInvitado.set(fechaYMDAR(fecha));
  }

  seleccionarMetodoPago(valor: MetodoPago): void {
    this.metodoPago.set(valor);
  }

  async aplicarCodigoCupon(): Promise<void> {
    if (this.validandoCupon()) return;
    this.validandoCupon.set(true);
    this.errorCuponUI.set(null);

    const res = await this.cuponesService.buscarContextoPorCodigo(this.codigoCuponInput(), this.usuarioContexto()?.userId);
    this.validandoCupon.set(false);

    if (!res.ok) {
      this.errorCuponUI.set(res.error);
      return;
    }

    const validacion = this.cuponesService.validarCuponPuro(res.data, this.usuarioContexto());
    if (!validacion.valido) {
      this.errorCuponUI.set(validacion.motivo);
      return;
    }

    this.cuponContexto.set(res.data);
    this.codigoCuponInput.set('');
    this.toast.exito(`Cupón ${res.data.cupon.codigo} aplicado.`);
  }

  quitarCupon(): void {
    this.cuponContexto.set(null);
    this.errorCuponUI.set(null);
  }

  alToggleUsarCredito(activo: boolean): void {
    this.usarCredito.set(activo);
    this.creditoSolicitado.set(activo ? this.maximoCreditoAplicable() : 0);
  }

  alCambiarMontoCredito(valorStr: string): void {
    const num = redondearMoneda(Math.max(0, Number(valorStr) || 0));
    this.creditoSolicitado.set(Math.min(num, this.maximoCreditoAplicable()));
  }

  async extenderTiempo(): Promise<void> {
    const res = await this.carrito.extenderTiempoReserva();
    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }
    this.toast.exito('Tiempo de reserva extendido.');
  }

  async pagar(): Promise<void> {
    if (!this.puedeConfirmar()) {
      this.emailTocado.set(true);
      return;
    }

    this.mensajeError.set(null);
    const usr = this.usuarioContexto();

    const edadMin = this.edadMinimaRequerida();
    if (edadMin > 0) {
      const fechaNac = usr ? usr.fechaNacimiento : this.fechaNacimientoInvitado();
      if (!fechaNac || edadEn(fechaNac) < edadMin) {
        if (edadMin >= 18) {
          this.modalBloqueoEdad.set(true);
        } else {
          this.mensajeError.set(`Esta película requiere tener al menos ${edadMin} años.`);
        }
        return;
      }
    }

    const fn = this.funcion()!;
    const peli = this.pelicula()!;

    const res = await this.comprasService.confirmarCompra({
      funcionId: fn.id,
      peliculaId: peli.id,
      butacas: this.carrito.butacas(),
      itemsCandy: this.itemsCandyCalculo(),
      canjeId: this.desglose().valeAplicado?.canjeId ?? null,
      cuponId: this.desglose().cuponAplicado?.id ?? null,
      creditoSolicitado: this.usarCredito() ? this.creditoSolicitado() : 0,
      metodoPago: this.desglose().metodoPagoEfectivo,
      totalMostrado: this.desglose().totalAPagar,
      requiereAdulto: this.esPeliculaMas18(),
      invitado: usr
        ? null
        : {
          email: this.emailInvitado().trim(),
          fechaNacimientoDeclarada: this.fechaNacimientoInvitado() || null,
        },
    });

    if (!res.ok) {
      if (res.codigo === 'BUTACA_OCUPADA' || res.codigo === 'HOLD_EXPIRADO') {
        this.toast.error(res.error);
        void this.router.navigate(['/pelicula', peli.id]);
        return;
      }
      if (res.codigo === 'VALE_YA_USADO' || res.codigo === 'TOTAL_MODIFICADO') {
        this.toast.error(res.error);
        this.valeSeleccionadoId.set(null);
        await this.inicializarCheckout();
        return;
      }
      this.mensajeError.set(res.error);
      return;
    }

    this.carrito.limpiarCarrito();
    void this.router.navigate(['/compra/exito', res.data.ordenId]);
  }

  formatearFechaHoraAR(iso: string): string {
    return formatearFechaHora(iso);
  }
}