import { inject, Injectable } from '@angular/core';
import { METODOS_PAGO, MetodoPago, TIPOS_BUTACA, TIPOS_RECOMPENSA } from '../models/constantes';
import { Butaca, Pelicula, TipoButaca } from '../models/database.types';
import { ContextoValeCalculo, DesgloseCalculoTotal, DetalleButacaCalculada, EntradaCalculoTotal, EstadoVentanaPreventa, ItemCandyCalculo, } from '../models/precios.models';
import { fechaYMDAR, sumarDiasYMDAR } from '../utils/fechas';
import { ConfiguracionService } from './configuracion.service';
import { CuponesService } from './cupones.service';

/** Redondea a 2 decimales usando round half up para mantener exactitud monetaria. */
export function redondearMoneda(valor: number): number {
  if (!Number.isFinite(valor)) return 0;
  return Math.round((valor + Number.EPSILON) * 100) / 100;
}

@Injectable({
  providedIn: 'root',
})
export class PreciosService {
  private readonly configService = inject(ConfiguracionService);
  private readonly cuponesService = inject(CuponesService);
  private readonly RECARGO_VIP_DEFAULT_PCT = 50;
  private readonly PUNTOS_POR_PESO_DEFAULT = 1;

  obtenerRecargoVipPct(): number {
    const raw = Number(this.configService.get<number>('recargo_vip_pct', this.RECARGO_VIP_DEFAULT_PCT));
    return Number.isFinite(raw) && raw >= 0 ? raw : this.RECARGO_VIP_DEFAULT_PCT;
  }

  obtenerPuntosPorPeso(): number {
    const raw = Number(this.configService.get<number>('puntos_por_peso', this.PUNTOS_POR_PESO_DEFAULT));
    return Number.isFinite(raw) && raw >= 0 ? raw : this.PUNTOS_POR_PESO_DEFAULT;
  }

  precioButaca(precioBase: number, tipo: TipoButaca, recargoVipPct?: number): number {
    const base = Number(precioBase) || 0;
    if (tipo === TIPOS_BUTACA.VIP) {
      const pct = recargoVipPct ?? this.obtenerRecargoVipPct();
      return redondearMoneda(base * (1 + pct / 100));
    }
    return redondearMoneda(base);
  }

  calcularSubtotalButacas(precioBase: number, butacas: ReadonlyArray<Pick<Butaca, 'tipo'>>, recargoVipPct?: number): number {
    const pct = recargoVipPct ?? this.obtenerRecargoVipPct();
    return redondearMoneda(butacas.reduce((acc, b) => acc + this.precioButaca(precioBase, b.tipo, pct), 0));
  }

  evaluarVentanaPreventa(
    pelicula: Pick<Pelicula, 'fecha_estreno' | 'preventa_habilitada' | 'preventa_dias' | 'preventa_pct'>,
    ahora: Date = new Date(),
    fechaFuncionIso?: string
  ): {
    estado: EstadoVentanaPreventa;
    fechaAperturaAR: string | null;
    esPreventa: boolean;
    porcentajeDescuento: number;
    diasRestantes: number;
    bloqueada: boolean;
    motivoBloqueo: string | null;
  } {
    if (!pelicula.preventa_habilitada) {
      return {
        estado: 'no_aplica',
        fechaAperturaAR: null,
        esPreventa: false,
        porcentajeDescuento: 0,
        diasRestantes: 0,
        bloqueada: false,
        motivoBloqueo: null,
      };
    }

    const dias = Math.max(1, Number(pelicula.preventa_dias) || 0);
    const fechaEstrenoAR = pelicula.fecha_estreno;
    const fechaAperturaAR = sumarDiasYMDAR(fechaEstrenoAR, -dias);
    const hoyStr = fechaYMDAR(ahora);

    if (hoyStr < fechaAperturaAR) {
      return {
        estado: 'antes_de_apertura',
        fechaAperturaAR,
        esPreventa: false,
        porcentajeDescuento: 0,
        diasRestantes: 0,
        bloqueada: true,
        motivoBloqueo: `La preventa de esta película habilita el ${fechaAperturaAR} (${dias} días antes del estreno).`,
      };
    }

    if (hoyStr >= fechaAperturaAR && hoyStr < fechaEstrenoAR) {
      const msHoy = Date.parse(`${hoyStr}T00:00:00Z`);
      const msEstreno = Date.parse(`${fechaEstrenoAR}T00:00:00Z`);
      const diasRestantes = Math.max(0, Math.round((msEstreno - msHoy) / 86_400_000));

      // Si la función elegida es muy posterior al estreno (más de 7 días), no aplica tarifa de preventa
      if (fechaFuncionIso) {
        const fechaFnAR = fechaYMDAR(fechaFuncionIso);
        const limiteFuncionesPreventa = sumarDiasYMDAR(fechaEstrenoAR, 6);
        if (fechaFnAR > limiteFuncionesPreventa) {
          return {
            estado: 'activa',
            fechaAperturaAR,
            esPreventa: false,
            porcentajeDescuento: 0,
            diasRestantes,
            bloqueada: false,
            motivoBloqueo: null,
          };
        }
      }

      const pct = Math.min(100, Math.max(0, Number(pelicula.preventa_pct) || 0));
      return {
        estado: 'activa',
        fechaAperturaAR,
        esPreventa: true,
        porcentajeDescuento: pct,
        diasRestantes,
        bloqueada: false,
        motivoBloqueo: null,
      };
    }

    return {
      estado: 'finalizada',
      fechaAperturaAR,
      esPreventa: false,
      porcentajeDescuento: 0,
      diasRestantes: 0,
      bloqueada: false,
      motivoBloqueo: null,
    };
  }

  /**
   * Motor único y puro de cálculo de compra.
   * Secuencia: base -> VIP -> preventa -> combos -> VALE DE PUNTOS -> CUPÓN -> CRÉDITO -> PUNTOS.
   */
  calcularTotal(entrada: EntradaCalculoTotal): DesgloseCalculoTotal {
    const ahora = entrada.ahora ?? new Date();
    const recargoVipPct = entrada.recargoVipPct ?? this.obtenerRecargoVipPct();
    const puntosPorPeso = entrada.puntosPorPeso ?? this.obtenerPuntosPorPeso();
    const precioBase = redondearMoneda(Number(entrada.funcion.precio_base) || 0);
    const preventa = this.evaluarVentanaPreventa(entrada.pelicula, ahora, entrada.funcion.inicio);

    const detalleButacas: DetalleButacaCalculada[] = entrada.butacas.map((butaca) => {
      const precioConRecargoVip = this.precioButaca(precioBase, butaca.tipo, recargoVipPct);
      const descuentoPreventa = preventa.esPreventa ? redondearMoneda(precioConRecargoVip * (preventa.porcentajeDescuento / 100)) : 0;
      const precioFinal = redondearMoneda(Math.max(0, precioConRecargoVip - descuentoPreventa));

      return {
        butacaId: butaca.id,
        fila: butaca.fila,
        numero: butaca.numero,
        tipo: butaca.tipo,
        precioBase,
        precioConRecargoVip,
        descuentoPreventa,
        precioFinal,
        esPreventa: preventa.esPreventa,
        cubiertaPorVale: false,
      };
    });

    const subtotalEntradasBruto = redondearMoneda(detalleButacas.reduce((acc, b) => acc + b.precioFinal, 0));

    const entradasIncluidasTotales = entrada.itemsCandy.reduce((acc, item) => {
      return item.esCombo ? acc + (Number(item.incluyeEntradas) || 0) * Math.max(0, item.cantidad) : acc;
    }, 0);

    const entradasCubiertasPorCombos = Math.min(detalleButacas.length, entradasIncluidasTotales);
    const valorBaseEfectivoEntrada = preventa.esPreventa ? redondearMoneda(precioBase * (1 - preventa.porcentajeDescuento / 100)) : precioBase;
    const descuentoEntradasPorCombos = redondearMoneda(Math.min(subtotalEntradasBruto, entradasCubiertasPorCombos * valorBaseEfectivoEntrada));

    // Aplicación del vale de fidelización ANTES del cupón
    let valeAplicado: ContextoValeCalculo | null = null;
    let valeNoAplicableMotivo: string | null = null;
    let descuentoVale = 0;
    let butacaBonificadaPorValeId: string | null = null;
    let itemCandyPorVale: ItemCandyCalculo | null = null;

    if (entrada.valeContexto && entrada.usuario) {
      const vale = entrada.valeContexto;
      if (vale.tipo === TIPOS_RECOMPENSA.ENTRADA) {
        const disponiblesParaVale = detalleButacas.filter((b) => b.precioFinal > 0);
        const subtotalRestanteTrasCombos = redondearMoneda(Math.max(0, subtotalEntradasBruto - descuentoEntradasPorCombos));

        if (disponiblesParaVale.length === 0 || subtotalRestanteTrasCombos <= 0) {
          valeNoAplicableMotivo = 'El vale de entrada requiere al menos una butaca paga en la selección.';
        } else {
          // DECISIÓN PROPIA: bonificar la entrada de menor precio final para no subsidiar recargo VIP con puntos estándar
          const masBarata = disponiblesParaVale.reduce((min, curr) => (curr.precioFinal < min.precioFinal ? curr : min));
          descuentoVale = redondearMoneda(Math.min(subtotalRestanteTrasCombos, masBarata.precioFinal));
          butacaBonificadaPorValeId = masBarata.butacaId;
          valeAplicado = vale;

          for (const det of detalleButacas) {
            if (det.butacaId === butacaBonificadaPorValeId) {
              det.precioFinal = 0;
              det.cubiertaPorVale = true;
            }
          }
        }
      } else if (vale.tipo === TIPOS_RECOMPENSA.PRODUCTO) {
        if (!vale.productoId) {
          valeNoAplicableMotivo = 'El vale no tiene un producto de Candy Bar asociado.';
        } else {
          valeAplicado = vale;
          itemCandyPorVale = {
            id: vale.productoId,
            nombre: vale.productoNombre ?? vale.descripcion,
            cantidad: 1,
            precioUnitario: 0,
            esCombo: false,
            incluyeEntradas: 0,
            esValeProducto: true,
          };
        }
      }
    }

    const subtotalEntradasNeto = redondearMoneda(Math.max(0, subtotalEntradasBruto - descuentoEntradasPorCombos - descuentoVale));
    const subtotalCandy = redondearMoneda(
      entrada.itemsCandy.reduce((acc, item) => acc + redondearMoneda(item.precioUnitario * Math.max(0, item.cantidad)), 0)
    );
    const subtotalGeneral = redondearMoneda(subtotalEntradasNeto + subtotalCandy);

    let cuponAplicado = null;
    let cuponRechazadoMotivo: string | null = null;
    let descuentoCupon = 0;

    if (entrada.cuponContexto) {
      const validacion = this.cuponesService.validarCuponPuro(entrada.cuponContexto, entrada.usuario, ahora);
      if (validacion.valido) {
        cuponAplicado = entrada.cuponContexto.cupon;
        const pctCupon = Math.min(100, Math.max(0, Number(cuponAplicado.porcentaje) || 0));
        descuentoCupon = redondearMoneda(Math.min(subtotalGeneral, redondearMoneda(subtotalGeneral * (pctCupon / 100))));
      } else {
        cuponRechazadoMotivo = validacion.motivo;
      }
    }

    const totalTrasCupon = redondearMoneda(Math.max(0, subtotalGeneral - descuentoCupon));
    const saldoCreditoDisponible = entrada.usuario ? redondearMoneda(Math.max(0, Number(entrada.saldoCreditoDisponible) || 0)) : 0;
    const creditoSolicitado = entrada.usuario ? redondearMoneda(Math.max(0, Number(entrada.creditoSolicitado) || 0)) : 0;
    const creditoAplicado = redondearMoneda(Math.min(saldoCreditoDisponible, creditoSolicitado, totalTrasCupon));
    const totalAPagar = redondearMoneda(Math.max(0, totalTrasCupon - creditoAplicado));

    const metodoPagoEfectivo: MetodoPago =
      totalAPagar === 0 && (creditoAplicado > 0 || valeAplicado !== null || descuentoCupon > 0)
        ? METODOS_PAGO.CREDITO_CUENTA
        : entrada.metodoPagoSeleccionado ?? METODOS_PAGO.TARJETA_CREDITO;

    const puntosGanados = entrada.usuario ? Math.max(0, Math.floor(totalAPagar * puntosPorPeso)) : 0;

    return {
      estadoPreventa: preventa.estado,
      fechaAperturaPreventaAR: preventa.fechaAperturaAR,
      esPreventa: preventa.esPreventa,
      porcentajePreventaAplicado: preventa.porcentajeDescuento,
      compraBloqueadaPorPreventa: preventa.bloqueada,
      motivoBloqueoPreventa: preventa.motivoBloqueo,

      detalleButacas,
      subtotalEntradasBruto,
      entradasCubiertasPorCombos,
      descuentoEntradasPorCombos,

      valeAplicado,
      valeNoAplicableMotivo,
      descuentoVale,
      butacaBonificadaPorValeId,
      itemCandyPorVale,

      subtotalEntradasNeto,
      subtotalCandy,
      subtotalGeneral,

      cuponAplicado,
      cuponRechazadoMotivo,
      descuentoCupon,
      totalTrasCupon,

      saldoCreditoDisponible,
      creditoAplicado,
      totalAPagar,
      metodoPagoEfectivo,

      puntosGanados,
    };
  }
}