import { ClasificacionPelicula, EstadoCandy, EstadoEntrada, EstadoFuncion, EstadoListaEspera, EstadoOrden, EstadoPelicula,
  EstadoPropuestaPelicula, FormatoFuncion, IdiomaFuncion, RolUsuario, TipoButaca, TipoNotificacion, TipoRecompensa, TipoSangre,
} from './database.types'

export interface OpcionCatalogo<T extends string> {
  valor: T;
  etiqueta: string;
}

export const MAX_BUTACAS_POR_COMPRA = 8;

export const ROLES_USUARIO = {
  CLIENTE: 'cliente',
  EMPLEADO: 'empleado',
  ADMIN: 'admin',
} as const satisfies Record<string, RolUsuario>;

export const TIPOS_SANGRE: readonly TipoSangre[] = [
  'A+',
  'A-',
  'B+',
  'B-',
  'AB+',
  'AB-',
  'O+',
  'O-',
] as const;

export const CLASIFICACIONES = {
  ATP: 'atp',
  MAS_13: '13',
  MAS_18: '18',
} as const satisfies Record<string, ClasificacionPelicula>;

export const CLASIFICACIONES_OPCIONES: readonly OpcionCatalogo<ClasificacionPelicula>[] = [
  { valor: 'atp', etiqueta: 'ATP (Apta todo público)' },
  { valor: '13', etiqueta: '+13 (Mayores de 13 años)' },
  { valor: '18', etiqueta: '+18 (Mayores de 18 años)' },
] as const;

export const CLASIFICACION_ETIQUETAS: Record<ClasificacionPelicula, string> = {
  atp: 'ATP',
  '13': '+13',
  '18': '+18',
};

export const FORMATOS_FUNCION = {
  D2: '2D',
  D3: '3D',
  D4: '4D',
  D5: '5D',
} as const satisfies Record<string, FormatoFuncion>;

export const FORMATOS_OPCIONES: readonly OpcionCatalogo<FormatoFuncion>[] = [
  { valor: '2D', etiqueta: '2D' },
  { valor: '3D', etiqueta: '3D' },
  { valor: '4D', etiqueta: '4D' },
  { valor: '5D', etiqueta: '5D' },
] as const;

export const IDIOMAS_FUNCION = {
  CASTELLANO: 'castellano',
  SUBTITULADA: 'subtitulada',
} as const satisfies Record<string, IdiomaFuncion>;

export const IDIOMAS_OPCIONES: readonly OpcionCatalogo<IdiomaFuncion>[] = [
  { valor: 'castellano', etiqueta: 'Castellano' },
  { valor: 'subtitulada', etiqueta: 'Subtitulada' },
] as const;

export const IDIOMA_ETIQUETAS: Record<IdiomaFuncion, string> = {
  castellano: 'Castellano',
  subtitulada: 'Subtitulada',
};

export const ESTADOS_PELICULA = {
  PROXIMAMENTE: 'proximamente',
  EN_CARTELERA: 'en_cartelera',
  FINALIZADA: 'finalizada',
} as const satisfies Record<string, EstadoPelicula>;

export const ESTADOS_PELICULA_OPCIONES: readonly OpcionCatalogo<EstadoPelicula>[] = [
  { valor: 'proximamente', etiqueta: 'Próximamente' },
  { valor: 'en_cartelera', etiqueta: 'En cartelera' },
  { valor: 'finalizada', etiqueta: 'Finalizada' },
] as const;

export const ESTADO_PELICULA_ETIQUETAS: Record<EstadoPelicula, string> = {
  proximamente: 'Próximamente',
  en_cartelera: 'En cartelera',
  finalizada: 'Finalizada',
};

export const ESTADOS_FUNCION = {
  PROGRAMADA: 'programada',
  CANCELADA: 'cancelada',
  FINALIZADA: 'finalizada',
} as const satisfies Record<string, EstadoFuncion>;

export const ESTADO_FUNCION_ETIQUETAS: Record<EstadoFuncion, string> = {
  programada: 'Programada',
  cancelada: 'Cancelada',
  finalizada: 'Finalizada',
};

export const ESTADOS_ORDEN = {
  PENDIENTE: 'pendiente',
  PAGADA: 'pagada',
  CANCELADA: 'cancelada',
  EXPIRADA: 'expirada',
} as const satisfies Record<string, EstadoOrden>;

export const ESTADO_ORDEN_ETIQUETAS: Record<EstadoOrden, string> = {
  pendiente: 'Pendiente',
  pagada: 'Pagada',
  cancelada: 'Cancelada',
  expirada: 'Expirada',
};

export const ESTADOS_CANDY = {
  PENDIENTE: 'pendiente',
  ENTREGADO: 'entregado',
  CANCELADO: 'cancelado',
} as const satisfies Record<string, EstadoCandy>;

export const ESTADOS_ENTRADA = {
  VALIDA: 'valida',
  USADA: 'usada',
  CANCELADA: 'cancelada',
} as const satisfies Record<string, EstadoEntrada>;

export const ESTADO_ENTRADA_ETIQUETAS: Record<EstadoEntrada, string> = {
  valida: 'Válida',
  usada: 'Usada',
  cancelada: 'Cancelada',
};

export const TIPOS_BUTACA = {
  ESTANDAR: 'estandar',
  ACCESIBLE: 'accesible',
  VIP: 'vip',
} as const satisfies Record<string, TipoButaca>;

export const TIPO_BUTACA_ETIQUETAS: Record<TipoButaca, string> = {
  estandar: 'Estándar',
  accesible: 'Accesible',
  vip: 'VIP',
};

export const TIPOS_NOTIFICACION = {
  ORDEN_CANCELADA: 'orden_cancelada',
  VENTA_ABIERTA: 'venta_abierta',
  FUNCION_CANCELADA: 'funcion_cancelada',
  TURNO_LISTA_ESPERA: 'turno_lista_espera',
  GENERAL: 'general',
} as const satisfies Record<string, TipoNotificacion>;

export const TIPO_NOTIFICACION_ETIQUETAS: Record<TipoNotificacion, string> = {
  orden_cancelada: 'Orden cancelada',
  venta_abierta: 'Preventa / Venta abierta',
  funcion_cancelada: 'Función cancelada',
  turno_lista_espera: 'Turno en lista de espera',
  general: 'Aviso',
};

export const TIPOS_CUPON = {
  PRIMERA_COMPRA: 'primera_compra',
  EDAD_MINIMA: 'edad_minima',
  GENERAL: 'general',
} as const;

export type TipoCupon = (typeof TIPOS_CUPON)[keyof typeof TIPOS_CUPON];

export const METODOS_PAGO = {
  TARJETA_CREDITO: 'tarjeta_credito',
  TARJETA_DEBITO: 'tarjeta_debito',
  MERCADO_PAGO: 'mercadopago',
  CREDITO_CUENTA: 'credito_cuenta',
} as const;

export type MetodoPago = (typeof METODOS_PAGO)[keyof typeof METODOS_PAGO];

export const METODOS_PAGO_OPCIONES: ReadonlyArray<{
  valor: MetodoPago;
  etiqueta: string;
}> = [
  { valor: METODOS_PAGO.TARJETA_CREDITO, etiqueta: 'Tarjeta de crédito' },
  { valor: METODOS_PAGO.TARJETA_DEBITO, etiqueta: 'Tarjeta de débito' },
  { valor: METODOS_PAGO.MERCADO_PAGO, etiqueta: 'Billetera virtual / Mercado Pago' },
];

export const MODOS_STAFF = {
  ENTRADA: 'entrada',
  CANDY: 'candy',
} as const;

export type ModoStaff = (typeof MODOS_STAFF)[keyof typeof MODOS_STAFF];

export const ACCIONES_AUDITORIA = {
  VALIDAR_ENTRADA: 'validar_entrada',
  ENTREGAR_CANDY: 'entregar_candy',
  CREAR_FUNCION: 'crear_funcion',
  EDITAR_PRECIO_FUNCION: 'editar_precio_funcion',
  DESACTIVAR_FUNCION: 'desactivar_funcion',
  CANCELAR_FUNCION: 'cancelar_funcion',
  RESOLVER_REEMBOLSO_MANUAL: 'resolver_reembolso_manual',
  CANCELAR_ORDEN: 'cancelar_orden',
  CREAR_RESENA: 'crear_resena',
  EDITAR_RESENA: 'editar_resena',
  ELIMINAR_RESENA: 'eliminar_resena',
  CREAR_RECOMPENSA: 'crear_recompensa',
  EDITAR_RECOMPENSA: 'editar_recompensa',
  TOGGLE_RECOMPENSA: 'toggle_recompensa',
  ACEPTAR_PROPUESTA: 'aceptar_propuesta',
  RECHAZAR_PROPUESTA: 'rechazar_propuesta',
} as const;

export const ACCION_AUDITORIA_ETIQUETAS: Record<string, string> = {
  validar_entrada: 'QR de entrada validado',
  entregar_candy: 'Retiro de Candy Bar entregado',
  crear_funcion: 'Función programada',
  editar_precio_funcion: 'Precio de función modificado',
  desactivar_funcion: 'Función desactivada',
  cancelar_funcion: 'Función cancelada por administración',
  resolver_reembolso_manual: 'Reembolso manual de orden anónima resuelto',
  cancelar_orden: 'Orden cancelada por cliente',
  crear_pelicula: 'Película creada',
  editar_pelicula: 'Película editada',
  eliminar_pelicula: 'Película dada de baja',
  crear_sala: 'Sala creada',
  editar_sala: 'Sala editada',
  crear_producto: 'Producto de Candy creado',
  editar_producto: 'Producto de Candy editado',
  crear_combo: 'Combo creado',
  editar_combo: 'Combo editado',
  crear_cupon: 'Cupón creado',
  editar_cupon: 'Cupón editado',
  crear_recompensa: 'Recompensa creada',
  editar_recompensa: 'Recompensa editada',
  toggle_recompensa: 'Estado de recompensa cambiado',
  editar_configuracion: 'Configuración general modificada',
  cambiar_rol: 'Rol de usuario modificado',
  crear_resena: 'Reseña publicada',
  editar_resena: 'Reseña editada',
  eliminar_resena: 'Reseña eliminada',
  aceptar_propuesta: 'Propuesta de película aceptada',
  rechazar_propuesta: 'Propuesta de película rechazada'
};

export const ENTIDAD_AUDITORIA_ETIQUETAS: Record<string, string> = {
  funciones: 'Funciones',
  entradas: 'Entradas',
  ordenes: 'Órdenes / Candy',
  peliculas: 'Películas',
  salas: 'Salas',
  productos: 'Productos Candy',
  combos: 'Combos',
  cupones: 'Cupones',
  recompensas: 'Recompensas',
  configuracion: 'Configuración',
  profiles: 'Usuarios',
  resenas: 'Reseñas',
  propuestas_pelicula: 'Propuestas de películas',
  lista_espera: 'Lista de espera',
};

export const TIPOS_RECOMPENSA = {
  ENTRADA: 'entrada',
  PRODUCTO: 'producto',
} as const satisfies Record<string, TipoRecompensa>;

export const TIPOS_RECOMPENSA_OPCIONES: readonly OpcionCatalogo<TipoRecompensa>[] = [
  { valor: 'entrada', etiqueta: 'Entrada de cine' },
  { valor: 'producto', etiqueta: 'Producto de Candy Bar' },
] as const;

export const TIPO_RECOMPENSA_ETIQUETAS: Record<TipoRecompensa, string> = {
  entrada: 'Entrada de cine',
  producto: 'Producto de Candy Bar',
};

export const PERMISOS_ADMIN = {
  PELICULAS: 'peliculas',
  SALAS: 'salas',
  FUNCIONES: 'funciones',
  CANDY: 'candy',
  CUPONES: 'cupones',
  RECOMPENSAS: 'recompensas',
  PRECIOS: 'precios',
  PROPUESTAS: 'propuestas',
  ESPERA: 'espera',
  REPORTES: 'reportes',
  AUDITORIA: 'auditoria',
  ROLES: 'roles',
} as const;

export type PermisoAdmin = (typeof PERMISOS_ADMIN)[keyof typeof PERMISOS_ADMIN];

export const PERMISO_ADMIN_ETIQUETAS: Record<PermisoAdmin, string> = {
  peliculas: 'Películas y géneros',
  salas: 'Salas y butacas',
  funciones: 'Programación de funciones',
  candy: 'Candy bar (productos y combos)',
  cupones: 'Cupones de descuento',
  recompensas: 'Recompensas y fidelización',
  precios: 'Precios y preventa',
  propuestas: 'Propuestas de películas',
  espera: 'Listas de espera',
  reportes: 'Reportes y facturación',
  auditoria: 'Log de auditoría',
  roles: 'Roles configurables (solo admin base)',
};

export const ESTADOS_PROPUESTA = {
  PENDIENTE: 'pendiente',
  ACEPTADA: 'aceptada',
  RECHAZADA: 'rechazada',
} as const satisfies Record<string, EstadoPropuestaPelicula>;

export const ESTADO_PROPUESTA_ETIQUETAS: Record<EstadoPropuestaPelicula, string> = {
  pendiente: 'Pendiente de revisión',
  aceptada: 'Aceptada',
  rechazada: 'Rechazada',
};

export const ESTADOS_LISTA_ESPERA = {
  ESPERANDO: 'esperando',
  NOTIFICADO: 'notificado',
  COMPRADO: 'comprado',
  VENCIDO: 'vencido',
  CANCELADO: 'cancelado',
} as const satisfies Record<string, EstadoListaEspera>;

export const ESTADO_LISTA_ESPERA_ETIQUETAS: Record<EstadoListaEspera, string> = {
  esperando: 'En espera',
  notificado: 'Turno activo (15 min)',
  comprado: 'Comprada',
  vencido: 'Turno vencido',
  cancelado: 'Cancelada',
};