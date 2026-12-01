export type EstadoEvaluacionEntrada =
  | 'lista_para_validar'
  | 'requiere_confirmacion_fecha'
  | 'ya_usada'
  | 'entrada_cancelada'
  | 'orden_cancelada'
  | 'funcion_cancelada'
  | 'no_encontrada';

export interface DetalleEntradaStaff {
  entradaId: string;
  ordenId: string;
  numeroOrden: number | null;
  codigoQr: string;
  peliculaTitulo: string;
  clasificacion: string;
  salaNombre: string;
  butacaEtiqueta: string;
  tipoButaca: string;
  funcionInicio: string;
  funcionFin: string;
  funcionFechaHoraAR: string;
  requiereAdulto: boolean;
  esPreventa: boolean;
  validadaAt: string | null;
  validadaPorNombre: string | null;
}

export interface EvaluacionEntradaResult {
  estado: EstadoEvaluacionEntrada;
  motivo: string;
  detalle: DetalleEntradaStaff | null;
  advertenciaFecha?: string;
}

export interface LineaCandyStaff {
  cantidad: number;
  nombre: string;
  esCombo: boolean;
}

export interface EvaluacionCandyResult {
  estado: 'listo_para_entregar' | 'ya_entregado' | 'sin_candy' | 'orden_cancelada' | 'no_encontrada';
  motivo: string;
  ordenId: string | null;
  numeroOrden: number | null;
  codigoCandy: string | null;
  codigoEscaneado: string;
  origenCodigo: 'codigo_candy' | 'codigo_qr_entrada' | null;
  entregadoAt: string | null;
  entregadoPorNombre: string | null;
  items: LineaCandyStaff[];
}