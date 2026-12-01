import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { SwPush } from '@angular/service-worker';
import { filter } from 'rxjs';
import { AuthService } from '../auth/auth.service';
import { Notificacion } from '../models/database.types';
import { TIPO_NOTIFICACION_ETIQUETAS, TIPOS_NOTIFICACION } from '../models/constantes';

export type EstadoPermisoNavegador = 'granted' | 'denied' | 'default' | 'unsupported';

const CLAVE_PREFERENCIA_AVISOS_PREFIX = 'citynema_avisos_navegador_';
const ICONO_AVISO_URL = '/icons/icon-192x192.png';

export interface PayloadNotificacionNavegador {
  notificacionId?: string;
  tipo?: string;
  funcion_id?: string | null;
  funcion_cancelada_id?: string | null;
  orden_id?: string | null;
  pelicula_id?: string | null;
  monto_acreditado?: number | null;
}

@Injectable({
  providedIn: 'root',
})
export class AvisosNavegadorService {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly swPush = inject(SwPush, { optional: true });

  private readonly permisoSignal = signal<EstadoPermisoNavegador>(this.leerPermisoActual());
  private readonly preferenciaActivaSignal = signal<boolean>(true);
  private readonly solicitandoSignal = signal<boolean>(false);

  // Evita disparar más de una vez la misma notificación nativa si hay múltiples canales/pestañas
  private readonly idsMostrados = new Set<string>();
  private clicksEscuchados = false;

  readonly permiso = computed(() => this.permisoSignal());
  readonly preferenciaActiva = computed(() => this.preferenciaActivaSignal());
  readonly solicitando = computed(() => this.solicitandoSignal());

  readonly puedeMostrarBotonActivar = computed(
    () => this.auth.estaAutenticado() && this.permisoSignal() === 'default'
  );

  constructor() {
    effect(() => {
      const userId = this.auth.perfil()?.id ?? null;
      if (userId) {
        this.cargarPreferenciaUsuario(userId);
        this.refrescarEstadoPermiso();
      } else {
        this.limpiarAlCerrarSesion();
      }
    });

    this.escucharClicsServiceWorker();
  }

  private leerPermisoActual(): EstadoPermisoNavegador {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  }

  refrescarEstadoPermiso(): void {
    this.permisoSignal.set(this.leerPermisoActual());
  }

  private clavePreferencia(userId: string): string {
    return `${CLAVE_PREFERENCIA_AVISOS_PREFIX}${userId}`;
  }

  private cargarPreferenciaUsuario(userId: string): void {
    try {
      const raw = localStorage.getItem(this.clavePreferencia(userId));
      if (raw === null) {
        this.preferenciaActivaSignal.set(true);
      } else {
        this.preferenciaActivaSignal.set(raw === 'true');
      }
    } catch {
      this.preferenciaActivaSignal.set(true);
    }
  }

  private guardarPreferenciaUsuario(userId: string, activa: boolean): void {
    try {
      localStorage.setItem(this.clavePreferencia(userId), String(activa));
    } catch {
      // Preferencia solo en memoria si localStorage no está disponible
    }
  }

  /**
   * Debe invocarse exclusivamente desde un clic directo del usuario.
   */
  async solicitarPermisoDesdeClic(): Promise<EstadoPermisoNavegador> {
    this.refrescarEstadoPermiso();
    const estadoActual = this.permisoSignal();

    if (estadoActual === 'unsupported' || estadoActual === 'denied') {
      return estadoActual;
    }

    if (estadoActual === 'granted') {
      const userId = this.auth.perfil()?.id;
      if (userId) {
        this.guardarPreferenciaUsuario(userId, true);
      }
      this.preferenciaActivaSignal.set(true);
      return 'granted';
    }

    if (this.solicitandoSignal()) {
      return estadoActual;
    }

    this.solicitandoSignal.set(true);
    try {
      const resultado = await Notification.requestPermission();
      this.permisoSignal.set(resultado);
      const userId = this.auth.perfil()?.id;
      if (userId) {
        this.guardarPreferenciaUsuario(userId, resultado === 'granted');
      }
      this.preferenciaActivaSignal.set(resultado === 'granted');
      return resultado;
    } catch {
      this.refrescarEstadoPermiso();
      return this.permisoSignal();
    } finally {
      this.solicitandoSignal.set(false);
    }
  }

  /**
   * Muestra una notificación nativa cuando llega un INSERT nuevo por Realtime.
   * No muestra si no hay sesión, si ya está leída o si el permiso no es 'granted'.
   */
  async mostrarNotificacionRealtime(notificacion: Notificacion): Promise<void> {
    if (!this.auth.estaAutenticado() || !this.auth.perfil()?.id) {
      return;
    }

    if (notificacion.leida) {
      return;
    }

    this.refrescarEstadoPermiso();
    if (this.permisoSignal() !== 'granted') {
      return;
    }

    if (!this.preferenciaActivaSignal()) {
      return;
    }

    if (notificacion.id && this.idsMostrados.has(notificacion.id)) {
      return;
    }
    if (notificacion.id) {
      this.idsMostrados.add(notificacion.id);
    }

    const titulo = TIPO_NOTIFICACION_ETIQUETAS[notificacion.tipo] ?? 'cityNema';
    const datosObj =
      notificacion.datos && typeof notificacion.datos === 'object' && !Array.isArray(notificacion.datos)
        ? (notificacion.datos as Record<string, unknown>)
        : {};

    const payload: PayloadNotificacionNavegador = {
      notificacionId: notificacion.id,
      tipo: notificacion.tipo,
      funcion_id: typeof datosObj['funcion_id'] === 'string' ? datosObj['funcion_id'] : null,
      funcion_cancelada_id:
        typeof datosObj['funcion_cancelada_id'] === 'string'
          ? datosObj['funcion_cancelada_id']
          : typeof datosObj['funcion_id'] === 'string'
            ? datosObj['funcion_id']
            : null,
      orden_id: typeof datosObj['orden_id'] === 'string' ? datosObj['orden_id'] : null,
      pelicula_id: typeof datosObj['pelicula_id'] === 'string' ? datosObj['pelicula_id'] : null,
      monto_acreditado:
        typeof datosObj['monto_acreditado'] === 'number' ? datosObj['monto_acreditado'] : null,
    };

    const opciones: NotificationOptions = {
      body: notificacion.mensaje,
      icon: ICONO_AVISO_URL,
      tag: notificacion.id,
      data: payload,
    };

    // 1. Preferir Service Worker registration.showNotification (escritorio + Android con SW activo)
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      try {
        const registration = await Promise.race<ServiceWorkerRegistration | null>([
          navigator.serviceWorker.ready,
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
        ]);

        if (registration && typeof registration.showNotification === 'function') {
          await registration.showNotification(titulo, opciones);
          return;
        }
      } catch {
        // Continúa al fallback new Notification()
      }
    }

    // 2. Fallback para ng serve o navegadores sin service worker listo
    try {
      const nativa = new Notification(titulo, opciones);
      nativa.onclick = () => {
        try {
          window.focus();
        } catch {
          // Ignorar si el navegador bloquea window.focus()
        }
        nativa.close();
        void this.navegarDesdePayload(payload);
      };
    } catch {
      // No romper el flujo si el entorno bloquea new Notification()
    }
  }

  private escucharClicsServiceWorker(): void {
    if (this.clicksEscuchados || !this.swPush) {
      return;
    }
    this.clicksEscuchados = true;

    this.swPush.notificationClicks
      .pipe(filter((event) => Boolean(event)))
      .subscribe((event) => {
        try {
          window.focus();
        } catch {
          // Ignorar si no es necesario
        }
        const data = (event.notification?.data ?? {}) as PayloadNotificacionNavegador;
        void this.navegarDesdePayload(data);
      });
  }

  /**
   * Mismo mapeo de navegación que usa NotificacionesCampanaComponent.
   */
  async navegarDesdePayload(datos: PayloadNotificacionNavegador): Promise<void> {
    if (!this.auth.estaAutenticado()) {
      return;
    }

    if (datos.tipo === TIPOS_NOTIFICACION.FUNCION_CANCELADA) {
      const targetPeliculaId =
        typeof datos.pelicula_id === 'string' && datos.pelicula_id
          ? datos.pelicula_id
          : 'resolver';
      const queryParams: Record<string, string | number> = {};
      if (typeof datos.funcion_cancelada_id === 'string' && datos.funcion_cancelada_id) {
        queryParams['funcionCanceladaId'] = datos.funcion_cancelada_id;
      }
      if (typeof datos.orden_id === 'string' && datos.orden_id) {
        queryParams['ordenId'] = datos.orden_id;
      }
      if (typeof datos.monto_acreditado === 'number' && datos.monto_acreditado > 0) {
        queryParams['monto'] = datos.monto_acreditado;
      }

      await this.router.navigate(['/cuenta/reubicar', targetPeliculaId], { queryParams });
      return;
    }

    if (datos.tipo === TIPOS_NOTIFICACION.VENTA_ABIERTA) {
      if (typeof datos.pelicula_id === 'string' && datos.pelicula_id) {
        await this.router.navigate(['/pelicula', datos.pelicula_id]);
        return;
      }
    }

    if (typeof datos.funcion_id === 'string' && datos.funcion_id) {
      await this.router.navigate(['/compra/asientos', datos.funcion_id]);
    } else if (typeof datos.orden_id === 'string' && datos.orden_id) {
      await this.router.navigate(['/cuenta/mis-compras']);
    }
  }

  limpiarAlCerrarSesion(): void {
    this.idsMostrados.clear();
    this.preferenciaActivaSignal.set(true);
    this.refrescarEstadoPermiso();
  }
}