# cityNema — Sistema de venta de entradas para cine

TP individual de Programación IV. Aplicación web (PWA) para un cine de una sede y varias salas: cartelera, compra de entradas con mapa de butacas en tiempo real, candy bar, descuentos, fidelización, cancelaciones con crédito, validación de QR por el personal y panel de administración.

- **App desplegada:** https://citynema-progra-iv.vercel.app/
- **Repositorio:** https://github.com/DanteSaldivar/citynema-progra-iv
- **Documento de requerimientos:** `REQUERIMIENTOS.md`

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | Angular 22.2.1 (standalone components, signals, Reactive Forms, rutas lazy) |
| Backend | Supabase (Postgres, Auth, Realtime, Storage) |
| PDF y QR | `jspdf`, `qrcode`; lectura de cámara con `@zxing/browser` |
| Gráficos | `chart.js` |
| PWA | `@angular/service-worker` |
| Deploy | Vercel |

Requisitos locales: Node 24, npm, TypeScript 6.

## Arquitectura

### Estructura de carpetas

| **Núcleo y UI compartida** | **Módulos de negocio (features)** |
|---|---|
| `src/app/core/` | `src/app/features/` |
| ├── auth/ | ├── admin/ |
| ├── directives/ | │ ├── admin-auditoria/ |
| ├── models/ | │ ├── admin-candy/ |
| ├── services/ | │ ├── admin-config/ |
| └── utils/ | │ ├── admin-dashboard/ |
| | │ ├── admin-espera/ |
| `src/app/shared/` | │ ├── admin-funciones/ |
| ├── ui/ | │ ├── admin-propuestas/ |
| │ ├── fecha-hora-select/ | │ ├── admin-roles/ |
| │ ├── navbar/ | │ ├── peliculas/ |
| │ ├── notificaciones-campana/ | │ ├── recompensas-admin/ |
| │ ├── pelicula-card/ | │ ├── salas/ |
| │ ├── sin-conexion/ | │ └── services/ |
| │ ├── sin-permiso/ | ├── auth/ |
| │ └── toast-container/ | ├── candy/ |
| └── utilidades/ | ├── catalogo/ |
| &nbsp;&nbsp;&nbsp; ├── modal/ | ├── compra/ |
| &nbsp;&nbsp;&nbsp; └── slider/ | ├── cuenta/ |
| | ├── propuestas/ |
| | ├── reseñas/ |
| | └── staff/ |

Cada feature es standalone y se carga de forma lazy. Un servicio por responsabilidad (`FuncionesService`, `PreciosService`, `ComprasService`, `CarritoService`, `PuntosService`, `CreditosService`, `ListaEsperaService`, etc.).

### Núcleo compartido

- **`Result<T>` + `traducirError`:** ningún componente maneja errores crudos de Supabase.
- **`fechas.ts`:** todo en `America/Argentina/Buenos_Aires` con `Intl`. Nunca `toISOString()` para fechas locales: "18hs" se guarda como 21:00 UTC.
- **`constantes.ts`:** una sola fuente de los valores que aceptan los `CHECK` de la base.
- **Guards que esperan la sesión** (`esperarInicializacion`) y mapa `PERMISOS_ADMIN` del que salen las rutas y el menú admin.
- **`AuditService`:** registra acciones sensibles en `audit_log` sin romper el flujo si falla.
- **`NotificacionesService`:** notificaciones in-app con Realtime (campanita) y alertas del navegador.

## Dónde vive cada regla de negocio

| Regla | Dónde |
|---|---|
| Sin solapamiento de funciones, margen de 30 min (simétrico) | `FuncionesService.hayConflicto`, margen leído de `configuracion` |
| Asignación automática de sala, programación recurrente | `FuncionesService.asignarSalaAutomatica`, vista previa por fecha |
| Una butaca no se vende dos veces | Índice único parcial en `entradas (funcion_id, butaca_id) where estado in ('valida','usada')`; error `23505` capturado en el front |
| Reserva temporal de butacas | `reservas_butaca` con `expira_at` = ahora + `minutos_hold_butaca` |
| Precio de butaca (VIP, accesible) | `PreciosService.precioButaca` |
| Cálculo total (preventa, combos, vale, cupón, crédito, puntos) | `PreciosService.calcularTotal()`, función pura usada por la UI y por la confirmación |
| Restricción de edad 13/18 y leyenda de adulto | Checkout y `ComprasService`; la leyenda va en la entrada y el PDF |
| QR de un solo uso | `UPDATE` condicional (`where estado='valida'`) con chequeo de filas afectadas |
| Cancelación de orden (hasta 2 h antes, con crédito) | RPC `cancelar_orden` |
| Canje de puntos | RPC `canjear_puntos` (genera un vale pendiente) |
| Cancelación de función por el cine (atómica) | RPC `cancelar_funcion` |
| Saldos de crédito y puntos | Ledger (`sum` con signo), sin saldo denormalizado |
| Promedio de reseñas, reportes | Consultas y agregación en TypeScript |

## Decisiones técnicas

- **Funciones SQL solo donde fallar a medias es costoso.** Son tres (`cancelar_orden`, `canjear_puntos`, `cancelar_funcion`), todas `SECURITY INVOKER` para que RLS se siga aplicando. Todo lo demás está en servicios de Angular.
- **Rol desde el JWT.** Las políticas de `profiles` toman el rol de `app_metadata`, que el cliente no puede editar, y evitan la recursión de políticas.
- **Realtime del mapa.** Los eventos `DELETE` no se pueden filtrar por columna, así que el cliente filtra por `funcion_id`. `reservas_butaca` tiene `REPLICA IDENTITY FULL` y un timer descarta localmente los holds vencidos.
- **Orden de inserción de la compra** pensado para no cobrar sin registrar: orden pendiente → entradas → candy → usos de cupón → crédito → puntos → marcar pagada. Si algo falla hay compensación manual.
- **Notificaciones in-app y navegador.** Las notificaciones se reflejan en tiempo real en la campanita de la interfaz y disparan notificaciones nativas del navegador cuando el usuario otorga permiso.
- **Códigos QR independientes para entradas y candy bar.** Cada entrada genera su propio código QR para el ingreso a sala, y las órdenes con candy bar generan un código/QR de retiro propio para el candy. Ambos flujos son independientes y no se mezclan ni se intercambian al validar.
- **PWA.** El service worker solo se registra en producción. Se cachea la lectura de cartelera con estrategia `freshness`. Nunca se cachean auth, órdenes, entradas, reservas, crédito ni puntos. Sin conexión las rutas de compra redirigen a `/sin-conexion`.

### Decisiones propias que la consigna no define


- Tope de 8 butacas por compra.
- Butacas accesibles sin recargo.
- No se programan funciones en el pasado ni antes del estreno.
- Preventa expresada como porcentaje de descuento por película.
- Un solo cupón por orden. Cupón de edad con `edad >= edad_minima` (para "más de 50" estricto se configura 51).
- Puntos = floor(total efectivamente pagado, sin contar crédito) × puntos por peso.
- Un vale de canje por orden. El vale de entrada deja en $0 la butaca más barata.
- Comprador anónimo en película 13/18: declara su fecha de nacimiento (declarada, no verificable). El registrado usa siempre la de su perfil.
- Nombre y email obligatorios para el invitado. El email se guarda en la orden, pero no se envía ningún correo.
- Pago simulado, sin pasarela.
- Reseñas solo para quien tiene una entrada validada de esa película.
- Elegibilidad de cancelación voluntaria: solo usuarios registrados (los anónimos no tienen cuenta donde acreditar).
- Cancelación de función: las órdenes anónimas quedan marcadas como "reembolso manual".


