import { Injectable, OnDestroy, computed, effect, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { SupabaseService } from '../supabase.service';
import { AuthService } from '../auth/auth.service';
import { Json, Notificacion, TipoNotificacion } from '../models/database.types';
import { ESTADOS_PELICULA } from '../models/constantes';
import { Result, fail, ok } from '../utils/result';
import { traducirError } from '../utils/errores';
import { fechaYMDAR, sumarDiasYMDAR } from '../utils/fechas';
import { ListaEsperaService } from './lista-espera.service';
import { AvisosNavegadorService } from './avisos-navegador.service';

@Injectable({
  providedIn: 'root',
})
export class NotificacionesService implements OnDestroy {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);
  private readonly listaEsperaService = inject(ListaEsperaService);
  private readonly avisosNavegador = inject(AvisosNavegadorService);

  private readonly listaSignal = signal<Notificacion[]>([]);
  private readonly cargandoSignal = signal<boolean>(false);
  private readonly errorSignal = signal<string | null>(null);

  readonly lista = computed(() => this.listaSignal());
  readonly cargando = computed(() => this.cargandoSignal());
  readonly error = computed(() => this.errorSignal());
  readonly noLeidas = computed(() => this.listaSignal().filter((n) => !n.leida).length);
  private ultimoChequeoAlertasMs = 0;

  private canal: RealtimeChannel | null = null;
  private usuarioSuscriptoId: string | null = null;
  private revisandoAlertas = false;

  constructor() {
    // Se suscribe automáticamente al iniciar sesión, revisa alertas pendientes y limpia al cerrar sesión
    effect(() => {
      const perfil = this.auth.perfil();

      if (perfil?.id) {
        if (this.usuarioSuscriptoId !== perfil.id) {
          this.usuarioSuscriptoId = perfil.id;
          void this.cargarInicial(perfil.id);
          this.suscribirTiempoReal(perfil.id);
          void this.revisarAlertasEstreno(perfil.id);
          this.listaEsperaService.iniciarEscuchaTurnos(perfil.id);
        }
      } else {
        this.usuarioSuscriptoId = null;
        this.limpiarCanal();
        this.listaEsperaService.detenerEscuchaTurnos();
        this.avisosNavegador.limpiarAlCerrarSesion();
        this.listaSignal.set([]);
        this.errorSignal.set(null);
      }
    });
  }

  async cargarInicial(userId?: string): Promise<Result<Notificacion[]>> {
    const uid = userId ?? this.auth.perfil()?.id;
    if (!uid) {
      this.listaSignal.set([]);
      return ok([]);
    }

    this.cargandoSignal.set(true);
    this.errorSignal.set(null);

    try {
      const { data, error } = await this.supabase.client
        .from('notificaciones')
        .select('*')
        .eq('user_id', uid)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(50);

      if (error) {
        const msg = traducirError(error);
        this.errorSignal.set(msg);
        return fail(msg);
      }

      const items = (data ?? []) as Notificacion[];
      this.listaSignal.set(items);
      return ok(items);
    } catch (err) {
      const msg = traducirError(err);
      this.errorSignal.set(msg);
      return fail(msg);
    } finally {
      this.cargandoSignal.set(false);
    }
  }

  private suscribirTiempoReal(userId: string): void {
    this.limpiarCanal();

    this.canal = this.supabase.client
      .channel(`notificaciones_usuario_${userId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'notificaciones',
          filter: `user_id=eq.${userId}`,
        },
        (payload) => {
          const nueva = payload.new as Notificacion;
          // Solo en INSERT por Realtime (nunca en carga inicial)
          if (!this.auth.estaAutenticado() || nueva.user_id !== this.auth.perfil()?.id || nueva.leida) {
            return;
          }

          let esNueva = false;
          this.listaSignal.update((actuales) => {
            if (actuales.some((n) => n.id === nueva.id)) return actuales;
            esNueva = true;
            return [nueva, ...actuales];
          });

          if (esNueva) {
            void this.avisosNavegador.mostrarNotificacionRealtime(nueva);
          }
        }
      )
      .subscribe();
  }

  async marcarLeida(id: string): Promise<Result<void>> {
    const uid = this.auth.perfil()?.id;
    if (!uid) return fail('No hay sesión activa.');

    const { error } = await this.supabase.client
      .from('notificaciones')
      .update({ leida: true })
      .eq('id', id)
      .eq('user_id', uid);

    if (error) return fail(traducirError(error));

    this.listaSignal.update((items) => items.map((n) => (n.id === id ? { ...n, leida: true } : n)));
    return ok(undefined);
  }

  async marcarTodasLeidas(): Promise<Result<void>> {
    const uid = this.auth.perfil()?.id;
    if (!uid) return fail('No hay sesión activa.');

    const { error } = await this.supabase.client
      .from('notificaciones')
      .update({ leida: true })
      .eq('user_id', uid)
      .eq('leida', false);

    if (error) return fail(traducirError(error));

    this.listaSignal.update((items) => items.map((n) => ({ ...n, leida: true })));
    return ok(undefined);
  }

  /** Método auxiliar para pruebas / eventos del propio usuario */
  async crearNotificacionPropia(
    tipo: TipoNotificacion,
    mensaje: string,
    datos: Record<string, Json> = {}
  ): Promise<Result<Notificacion>> {
    const uid = this.auth.perfil()?.id;
    if (!uid) return fail('Iniciá sesión para probar notificaciones.');

    const { data, error } = await this.supabase.client
      .from('notificaciones')
      .insert({
        user_id: uid,
        tipo,
        mensaje,
        datos,
      })
      .select('*')
      .single();

    if (error || !data) return fail(traducirError(error));
    return ok(data as Notificacion);
  }

  /**
   * Revisa alertas pendientes (notificada=false) del usuario al iniciar sesión
   * o abrir la app. Si la película ya está en cartelera o dentro de su ventana de preventa habilitada,
   * marca notificada=true de forma condicional (evita duplicados) e inserta notificación 'venta_abierta'.
   */
  async revisarAlertasEstreno(userId?: string, forzar = false): Promise<void> {
    const uid = userId ?? this.auth.perfil()?.id;
    if (!uid || this.revisandoAlertas) return;

    const ahoraMs = Date.now();
    if (!forzar && ahoraMs - this.ultimoChequeoAlertasMs < 5_000) return;

    this.revisandoAlertas = true;
    this.ultimoChequeoAlertasMs = ahoraMs;
    try {
      const { data: alertas, error } = await this.supabase.client
        .from('alertas_estreno')
        .select(
          'id, pelicula_id, peliculas!inner(id, titulo, estado, activa, fecha_estreno, preventa_habilitada, preventa_dias)'
        )
        .eq('user_id', uid)
        .eq('notificada', false)
        .eq('peliculas.activa', true);

      if (error || !alertas || alertas.length === 0) return;

      const hoy = fechaYMDAR();

      for (const row of alertas as Array<Record<string, unknown>>) {
        const alertaId = String(row['id']);
        const peliculaId = String(row['pelicula_id']);
        const peli = row['peliculas'] as {
          titulo?: string;
          estado?: string;
          fecha_estreno?: string;
          preventa_habilitada?: boolean;
          preventa_dias?: number;
        } | null;

        if (!peli || !peli.fecha_estreno) continue;

        const enCartelera = peli.estado === ESTADOS_PELICULA.EN_CARTELERA || peli.fecha_estreno <= hoy;
        const fechaInicioPreventa =
          peli.preventa_habilitada && Number(peli.preventa_dias) > 0
            ? sumarDiasYMDAR(peli.fecha_estreno, -Number(peli.preventa_dias))
            : null;
        const enPreventaActiva =
          peli.estado === ESTADOS_PELICULA.PROXIMAMENTE &&
          Boolean(fechaInicioPreventa && hoy >= fechaInicioPreventa && hoy < peli.fecha_estreno);

        if (!enCartelera && !enPreventaActiva) continue;

        // Update condicional (notificada=false) para garantizar que nunca se dispare dos veces
        const { data: actualizada, error: errUpd } = await this.supabase.client
          .from('alertas_estreno')
          .update({ notificada: true })
          .eq('id', alertaId)
          .eq('user_id', uid)
          .eq('notificada', false)
          .select('id');

        if (errUpd || !actualizada || actualizada.length === 0) continue;

        const titulo = peli.titulo ?? 'Una película de tu lista';
        const mensaje = enPreventaActiva
          ? `¡Abrió la preventa para "${titulo}"! Ya podés reservar tus butacas con descuento.`
          : `¡Ya se abrió la venta de entradas para "${titulo}"!`;

        const { data: notifInsertada } = await this.supabase.client
          .from('notificaciones')
          .insert({
            user_id: uid,
            tipo: 'venta_abierta' as TipoNotificacion,
            mensaje,
            datos: { pelicula_id: peliculaId },
          })
          .select('*')
          .single();

        if (notifInsertada) {
          const nueva = notifInsertada as Notificacion;
          this.listaSignal.update((actuales) =>
            actuales.some((n) => n.id === nueva.id) ? actuales : [nueva, ...actuales]
          );
        }
      }
    } finally {
      this.revisandoAlertas = false;
    }
  }

  private limpiarCanal(): void {
    if (this.canal) {
      void this.supabase.client.removeChannel(this.canal);
      this.canal = null;
    }
  }

  ngOnDestroy(): void {
    this.limpiarCanal();
  }
}