import { MetodoPago } from './constantes';
import { Butaca, Cupon, Funcion, Pelicula, TipoButaca, TipoRecompensa } from './database.types';

export interface ItemCandyCalculo {
  id: string;
  nombre: string;
  cantidad: number;
  precioUnitario: number;
  esCombo: boolean;
  incluyeEntradas?: number;
  esValeProducto?: boolean;
}

export interface ContextoUsuarioCalculo {
  userId: string;
  fechaNacimiento: string;
  tieneOrdenesPagadasPrevias: boolean;
}

export interface ContextoCuponCalculo {
  cupon: Cupon;
  usosTotalesActuales: number;
  usosUsuarioActuales: number;
}

export interface ContextoValeCalculo {
  canjeId: string;
  recompensaId: string;
  descripcion: string;
  tipo: TipoRecompensa;
  productoId: string | null;
  productoNombre: string | null;
}

export interface EntradaCalculoTotal {
  funcion: Pick<Funcion, 'precio_base'> & Partial<Pick<Funcion, 'inicio'>>;
  butacas: ReadonlyArray<Pick<Butaca, 'id' | 'fila' | 'numero' | 'tipo'>>;
  pelicula: Pick<Pelicula, 'fecha_estreno' | 'preventa_habilitada' | 'preventa_dias' | 'preventa_pct'>;
  itemsCandy: ReadonlyArray<ItemCandyCalculo>;
  valeContexto?: ContextoValeCalculo | null;
  cuponContexto?: ContextoCuponCalculo | null;
  saldoCreditoDisponible?: number;
  creditoSolicitado?: number;
  metodoPagoSeleccionado?: MetodoPago;
  usuario?: ContextoUsuarioCalculo | null;
  recargoVipPct?: number;
  puntosPorPeso?: number;
  ahora?: Date;
}

export interface DetalleButacaCalculada {
  butacaId: string;
  fila: string;
  numero: number;
  tipo: TipoButaca;
  precioBase: number;
  precioConRecargoVip: number;
  descuentoPreventa: number;
  precioFinal: number;
  esPreventa: boolean;
  cubiertaPorVale?: boolean;
}

export type EstadoVentanaPreventa = 'no_aplica' | 'antes_de_apertura' | 'activa' | 'finalizada';

export interface DesgloseCalculoTotal {
  estadoPreventa: EstadoVentanaPreventa;
  fechaAperturaPreventaAR: string | null;
  esPreventa: boolean;
  porcentajePreventaAplicado: number;
  compraBloqueadaPorPreventa: boolean;
  motivoBloqueoPreventa: string | null;

  detalleButacas: DetalleButacaCalculada[];
  subtotalEntradasBruto: number;
  entradasCubiertasPorCombos: number;
  descuentoEntradasPorCombos: number;

  valeAplicado: ContextoValeCalculo | null;
  valeNoAplicableMotivo: string | null;
  descuentoVale: number;
  butacaBonificadaPorValeId: string | null;
  itemCandyPorVale: ItemCandyCalculo | null;

  subtotalEntradasNeto: number;
  subtotalCandy: number;
  subtotalGeneral: number;

  cuponAplicado: Cupon | null;
  cuponRechazadoMotivo: string | null;
  descuentoCupon: number;
  totalTrasCupon: number;

  saldoCreditoDisponible: number;
  creditoAplicado: number;
  totalAPagar: number;
  metodoPagoEfectivo: MetodoPago;

  puntosGanados: number;
}