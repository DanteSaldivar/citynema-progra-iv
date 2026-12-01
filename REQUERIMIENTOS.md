# Documento de Requerimientos — cityNema

**Proyecto:** Sistema de Gestión y Venta de Entradas de Cine  
**Materia:** Programación IV — Trabajo Práctico Individual  

---

## 1. Contexto y alcance

### 1.1 Objetivo del sistema
Desarrollar una aplicación web para centralizar la operación integral de un establecimiento de cine de una única sede con múltiples salas, abarcando:

1. **Venta al público:** consulta de cartelera, selección de butacas en tiempo real, compra de entradas y productos de candy bar, emisión de comprobantes PDF con código QR, reseñas, programa de fidelización, cancelaciones con crédito, lista de espera y propuestas de películas.
2. **Operación en sala:** validación de accesos y entrega de productos de candy bar mediante escaneo de códigos QR por cámara o ingreso manual.
3. **Gestión administrativa:** administración de películas, salas, funciones recurrentes, precios, descuentos, recompensas, roles configurables, lista de espera, reportes exportables y auditoría.

## 2. Actores y roles del sistema

| Actor | Descripción | Autenticación |
|---|---|---|
| **Visitante anónimo** | Consulta la cartelera y puede realizar compras de entradas y candy bar ingresando nombre y email de contacto. | No |
| **Cliente registrado** | Accede a compra, historial ("Mis películas"), reseñas, cupón de bienvenida, acumulación y canje de puntos, crédito por cancelación, lista de espera y propuestas de películas. | Sí |
| **Empleado** | Valida códigos QR de entradas y retiros de candy bar en sala (con respaldo de ingreso manual). | Sí |
| **Administrador / Rol personalizado** | Gestiona catálogo, salas, funciones, precios, promociones, reportes, auditoría y roles configurables por sección del panel. | Sí |

---

## 3. Requerimientos funcionales

Niveles de prioridad:
- **P0 (Crítico):** Indispensable para la operación básica del sistema.
- **P1 (Importante):** Funcionalidad necesaria dentro del alcance principal.
- **P2 (Deseable):** Funcionalidad complementaria y ampliaciones.

### 3.1 Autenticación y usuarios (AUT)
- **AUT-01 (P0):** Registro de clientes solicitando email, nombre, apellido, fecha de nacimiento, tipo de sangre, color de ojos y cantidad de días de vacaciones anuales.
- **AUT-02 (P0):** Inicio y cierre de sesión mediante email y contraseña.
- **AUT-03 (P0):** Soporte para los roles base: cliente, empleado y administrador.
- **AUT-04 (P0):** Compra sin registro como visitante anónimo, solicitando nombre y email de contacto.
- **AUT-05 (P1):** Consulta y del perfil del usuario, visualizando saldo de puntos, crédito disponible e historial de canjes.

### 3.2 Catálogo y cartelera (CAT)
- **CAT-01 (P1):** Visualización en portada de las 3 películas más vendidas, permitiendo al administrador configurar películas destacadas y su orden.
- **CAT-02 (P0):** Buscador por título y sinopsis combinado con filtros por género (soportando múltiples géneros por película).
- **CAT-03 (P0):** Ficha de película con imagen/póster, nombre, sinopsis, duración, géneros, clasificación por edad y puntuación promedio de reseñas.
- **CAT-04 (P0):** Listado de funciones disponibles con fecha, hora, sala, formato (`2D`, `3D`, `4D`, `5D`) e idioma (`castellano`, `subtitulada`).
- **CAT-05 (P1):** Sección *"Próximamente"* para películas previas a su fecha de estreno.
- **CAT-06 (P2):** Suscripción a alertas de estreno para clientes registrados, notificando cuando se habilita la venta.
- **CAT-07 (P2):** Sección *"Mis películas"* con el historial visual de funciones vistas (pósters, fechas y calificación propia).

### 3.3 Reseñas (RES)
- **RES-01 (P1):** Calificación de películas con estrellas del 1 al 5 y comentario corto (máximo 300 caracteres).
- **RES-02 (P1):** Visualización de reseñas, promedio y cantidad de calificaciones antes de iniciar la compra.
- **RES-03 (P1):** Restricción de publicación exclusivamente a clientes registrados que posean una entrada validada de esa película.

### 3.4 Compra de entradas (COM)
- **COM-01 (P0):** Selección de función y butacas mediante un mapa visual interactivo de la sala.
- **COM-02 (P0):** Actualización en tiempo real de la disponibilidad y ocupación de butacas entre sesiones simultáneas.
- **COM-03 (P0):** Diferenciación visual de butacas accesibles y butacas VIP, comunicando explícitamente el tipo de butaca y el recargo VIP antes de confirmar el pago.
- **COM-04 (P0):** Bloqueo temporal de butacas durante el proceso de compra e impedimento de venta concurrente duplicada.
- **COM-05 (P0):** Restricción de compra según clasificación por edad (`+13` / `+18`) e inclusión de leyenda obligatoria de acompañamiento adulto en la entrada y el comprobante PDF.
- **COM-06 (P0):** Generación de comprobante PDF descargable con los datos de la entrada y código QR.
- **COM-07 (P1):** Compra integrada de productos y combos de candy bar junto con las entradas.
- **COM-08 (P2):** Destacado visual de combos promocionales durante el flujo de compra.

### 3.5 Candy bar (CAN)
- **CAN-01 (P1):** ABM de categorías de productos.
- **CAN-02 (P1):** ABM de productos, asignación de categorías y configuración de precios.
- **CAN-03 (P1):** Creación de combos promocionales (entrada + pochoclos + bebida) a precio fijo configurable.
- **CAN-04 (P1):** Retiro de productos de candy bar mediante el código de retiro de la orden o el QR entregado al momento de la compra.

### 3.6 Descuentos y promociones (DES)
- **DES-01 (P1):** Asignación automática de un cupón de bienvenida aplicable en la primera compra de nuevos clientes registrados.
- **DES-02 (P1):** Configuración administrativa del porcentaje del cupón de bienvenida (valor inicial: 20 %).
- **DES-03 (P1):** Creación de cupones exclusivos segmentados por edad mínima.
- **DES-04 (P1):** Configuración de preventa por película, con apertura predeterminada 7 días antes del estreno y porcentaje de descuento especial (configurable).

### 3.7 Fidelización (FID)
- **FID-01 (P2):** Acumulación de 1 punto por cada peso efectivamente pagado en compras de clientes registrados.
- **FID-02 (P2):** Canje de puntos por vales de entradas gratuitas o productos de candy bar.
- **FID-03 (P2):** Configuración administrativa del costo en puntos de cada recompensa.
- **FID-04 (P2):** Consulta de saldo de puntos e historial de canjes en el perfil del usuario.

### 3.8 Cancelaciones y crédito (CRE)
- **CRE-01 (P2):** Cancelación voluntaria de compras por clientes registrados hasta 2 horas antes del inicio de la función, acreditando el importe en cuenta sin devolución de dinero.
- **CRE-02 (P2):** Consulta del saldo de crédito en el perfil y utilización como medio de pago (total o parcial) en compras posteriores.
- **CRE-03 (P2):** Liberación inmediata de butacas, invalidación de códigos QR, reversión de puntos acumulados y liberación del cupón utilizado al cancelar una orden.

### 3.9 Validación en sala (VAL)
- **VAL-01 (P0):** Escaneo de códigos QR mediante la cámara del dispositivo para validar acceso a sala y entrega de candy bar.
- **VAL-02 (P0):** Ingreso manual del código como alternativa ante fallos del lector.
- **VAL-03 (P0):** Invalidación inmediata del código QR tras su primer uso.
- **VAL-04 (P0):** Visualización en pantalla de los datos críticos al validar (película, función, butaca, tipo de butaca y advertencia de acompañante adulto).

### 3.10 Administración y reportes (ADM / REP)
- **ADM-01 (P0):** ABM de películas y géneros.
- **ADM-02 (P0):** ABM de salas y consulta de su distribución de butacas.
- **ADM-03 (P0):** ABM de funciones con asignación automática de sala disponible, impidiendo superposiciones y respetando un margen mínimo de 30 minutos entre funciones.
- **ADM-04 (P1):** Programación de funciones recurrentes por días de la semana y horario con asignación automática de sala.
- **ADM-05 (P1):** ABM de cupones, productos, categorías, combos, recompensas y parámetros generales.
- **ADM-06 (P2):** Registro de auditoría (log de actividad) con usuario responsable, acción realizada, fecha y hora.
- **REP-01 (P1):** Reporte diario de facturación y cantidad de entradas vendidas, exportable a PDF y Excel.
- **REP-02 (P2):** Gráficos de películas más vistas por semana y por mes, e indicador del producto de candy bar más vendido.

### 3.11 Notificaciones y PWA (NOT)
- **NOT-01 (P0):** Aplicación instalable como PWA con manifiesto, iconos y service worker.
- **NOT-02 (P2):** Notificaciones dentro de la aplicación (campanita en tiempo real) y alertas del navegador ante apertura de preventas o novedades.

---

## 4. Módulo de Recuperatorio (Ampliación funcional)

Esta sección agrupa los requerimientos incorporados en la ampliación del alcance del proyecto:

### 4.1 Propuestas de películas (PRO)
- **PRO-01 (P2):** Los clientes registrados pueden enviar propuestas de películas indicando título, descripción y motivo, con un límite de una propuesta pendiente a la vez por usuario.
- **PRO-02 (P2):** El administrador visualiza las propuestas recibidas y puede aceptarlas o rechazarlas; al aceptar una propuesta, se abre el formulario de alta de película con los datos precargados.

### 4.2 Roles configurables (ROL)
- **ROL-01 (P2):** El administrador puede crear roles personalizados definiendo permisos granulares por sección del panel administrativo y asignarlos a usuarios.

### 4.3 Lista de espera (ESP)
- **ESP-01 (P2):** En funciones con localidades agotadas, los clientes registrados pueden inscribirse en una lista de espera.
- **ESP-02 (P2):** Al liberarse una butaca, el sistema notifica automáticamente al primer usuario de la cola, otorgándole una ventana de 15 minutos para concretar la compra antes de ceder el turno al siguiente.
- **ESP-03 (P2):** El cliente visualiza en su cuenta las listas en las que está inscripto y su posición actual; el administrador visualiza la cantidad de personas en espera por función.

### 4.4 Cancelación de función por el cine (CAN-FUN)
- **CAN-FUN-01 (P2):** El administrador puede cancelar una función completa de forma atómica (se acredita a todos los compradores o a ninguno): el monto total abonado (entradas y candy bar incluidos) pasa a crédito en la cuenta de los clientes registrados (o se marca para reembolso manual en compras anónimas), se liberan todas las butacas y se notifica a cada comprador.
- **CAN-FUN-02 (P2):** El sistema ofrece a los compradores afectados la posibilidad de reubicarse en otra función disponible de la misma película utilizando el crédito generado.

---

## 6. Requerimientos no funcionales

- **RNF-01 (Usabilidad e interfaz):** Identidad visual propia y coherente, diseñada para minimizar el desplazamiento vertical (*poco scroll*) tanto para clientes como para el personal en sala.
- **RNF-02 (Controles de fecha y hora):** Implementación de selectores personalizados de fecha y hora, evitando controles *datepicker* nativos tradicionales.
- **RNF-03 (Tiempo real y concurrencia):** Sincronización instantánea del estado de las butacas y control de integridad transaccional ante compras concurrentes.
- **RNF-04 (Seguridad):** Autenticación segura y control de acceso basado en roles con políticas de seguridad a nivel de fila (RLS).
- **RNF-05 (PWA y conectividad):** Instalable como aplicación progresiva mediante manifiesto y service worker, con manejo controlado ante pérdida de conexión.
---


