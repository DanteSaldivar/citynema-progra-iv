import { Injectable, OnDestroy, inject, signal } from '@angular/core';
import { RealtimeChannel } from '@supabase/supabase-js';
import { AuthService } from '../../core/auth/auth.service';
import { ESTADOS_ENTRADA, ESTADOS_FUNCION, ESTADOS_LISTA_ESPERA, TIPOS_NOTIFICACION } from '../../core/models/constantes';
import { EstadoListaEspera, ListaEsperaItem } from '../../core/models/database.types';
import { SupabaseService } from '../../core/supabase.service';
import { traducirError } from '../../core/utils/errores';
import { fail, ok, Result } from '../../core/utils/result';

export interface MiListaEsperaDetalle {
  id: string;
  funcion_id: string;
  pelicula_id: string;
  pelicula_titulo: string;
  pelicula_poster_url: string | null;
  sala_nombre: string;
  funcion_inicio: string;
  funcion_formato: string;
  funcion_idioma: string;
  estado: EstadoListaEspera;
  notificado_at: string | null;
  expira_at: string | null;
  created_at: string;
  posicion: number | null;
}

export interface ResumenEsperaAdminItem {
  funcion_id: string;
  pelicula_titulo: string;
  sala_nombre: string;
  funcion_inicio: string;
  funcion_formato: string;
  cantidad_esperando: number;
  cantidad_notificados: number;
  total_activos: number;
}

export interface EstadoTurnoFuncion {
  butacasLibres: number;
  turnosActivosOtros: number;
  miTurnoActivo: ListaEsperaItem | null;
}

@Injectable({
  providedIn: 'root',
})
export class ListaEsperaService implements OnDestroy {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);

  private canalPerfil: RealtimeChannel | null = null;
  private canalLiberaciones: RealtimeChannel | null = null;
  private usuarioEscuchandoId: string | null = null;
  private reclamando = false;

  /**
   * Lee `configuracion.minutos_espera_lista` (por defecto 15 minutos, RF-ESP-04).
   */
  async obtenerMinutosEspera(): Promise<number> {
    const { data, error } = await this.supabase.client
      .from('configuracion')
      .select('valor')
      .eq('clave', 'minutos_espera_lista')
      .maybeSingle();

    if (error || !data) {
      return 15;
    }

    const num = Number(data.valor);
    return Number.isFinite(num) && num > 0 ? num : 15;
  }

  private esFuncionVigente(inicioIso: string | null | undefined, ahoraMs = Date.now()): boolean {
    if (!inicioIso) return false;
    const inicioMs = new Date(inicioIso).getTime();
    return Number.isFinite(inicioMs) && inicioMs > ahoraMs;
  }

  /**
   * Calcula las butacas libres reales de una función (capacidad activa - entradas 'valida'/'usada' - reservas vigentes).
   */
  async contarButacasLibres(funcionId: string): Promise<Result<number>> {
    const { data: fnData, error: errFn } = await this.supabase.client
      .from('funciones')
      .select('id, sala_id, estado')
      .eq('id', funcionId)
      .maybeSingle();

    if (errFn || !fnData) {
      return fail('No se pudo verificar la disponibilidad de la función.');
    }

    if (fnData.estado !== ESTADOS_FUNCION.PROGRAMADA) {
      return ok(0);
    }

    const ahoraIso = new Date().toISOString();

    const [resCapacidad, resEntradas, resReservas] = await Promise.all([
      this.supabase.client
        .from('butacas')
        .select('id', { count: 'exact', head: true })
        .eq('sala_id', fnData.sala_id)
        .eq('activa', true),
      this.supabase.client
        .from('entradas')
        .select('id', { count: 'exact', head: true })
        .eq('funcion_id', funcionId)
        .in('estado', [ESTADOS_ENTRADA.VALIDA, ESTADOS_ENTRADA.USADA]),
      this.supabase.client
        .from('reservas_butaca')
        .select('id', { count: 'exact', head: true })
        .eq('funcion_id', funcionId)
        .gt('expira_at', ahoraIso),
    ]);

    if (resCapacidad.error || resEntradas.error || resReservas.error) {
      return fail('No se pudo calcular la ocupación actual de la sala.');
    }

    const capacidad = resCapacidad.count ?? 0;
    const ocupadas = (resEntradas.count ?? 0) + (resReservas.count ?? 0);
    return ok(Math.max(0, capacidad - ocupadas));
  }

  /**
   * RF-ESP-01: Verifica si una función tiene 0 butacas disponibles.
   */
  async verificarFuncionAgotada(funcionId: string): Promise<Result<boolean>> {
    const resTurnos = await this.evaluarEstadoTurnosFuncion(funcionId);
    if (!resTurnos.ok) {
      return fail(resTurnos.error);
    }

    // Si el usuario actual tiene su turno activo de 15 min, NO está agotada para él
    if (resTurnos.data.miTurnoActivo) {
      return ok(false);
    }

    const disponiblesParaMi = resTurnos.data.butacasLibres - resTurnos.data.turnosActivosOtros;
    return ok(disponiblesParaMi <= 0);
  }

  /**
   * Vence por consulta (UPDATE condicional) todos los turnos 'notificado'
   * cuyo expira_at ya pasó, sin usar procesos en segundo plano.
   */
  async vencerTurnosExpirados(funcionId?: string): Promise<void> {
    const ahoraIso = new Date().toISOString();
    let query = this.supabase.client
      .from('lista_espera')
      .update({ estado: ESTADOS_LISTA_ESPERA.VENCIDO })
      .eq('estado', ESTADOS_LISTA_ESPERA.NOTIFICADO)
      .lt('expira_at', ahoraIso);

    if (funcionId) {
      query = query.eq('funcion_id', funcionId);
    }

    await query;
  }

  /**
   * Evalúa el estado de turnos activos en una función para proteger en el mapa
   * las butacas liberadas mientras haya usuarios con turno vigente de 15 min.
   */
  async evaluarEstadoTurnosFuncion(funcionId: string): Promise<Result<EstadoTurnoFuncion>> {
    await this.auth.esperarInicializacion();
    await this.vencerTurnosExpirados(funcionId);

    const resLibres = await this.contarButacasLibres(funcionId);
    if (!resLibres.ok) {
      return fail(resLibres.error);
    }

    const ahoraIso = new Date().toISOString();
    const userId = this.auth.perfil()?.id ?? null;

    const { data: notificadosData, error: errNotif } = await this.supabase.client
      .from('lista_espera')
      .select('id, funcion_id, user_id, estado, notificado_at, expira_at, created_at')
      .eq('funcion_id', funcionId)
      .eq('estado', ESTADOS_LISTA_ESPERA.NOTIFICADO)
      .gt('expira_at', ahoraIso);

    if (errNotif) {
      return fail(traducirError(errNotif));
    }

    const activos = (notificadosData ?? []) as ListaEsperaItem[];
    const miTurnoActivo = userId ? activos.find((a) => a.user_id === userId) ?? null : null;
    const turnosActivosOtros = activos.filter((a) => a.user_id !== userId).length;

    return ok({
      butacasLibres: resLibres.data,
      turnosActivosOtros,
      miTurnoActivo,
    });
  }

  /**
   * Reclama el turno de 15 minutos desde la sesión del usuario en espera cuando:
   * - La función sigue programada y tiene butacas libres > turnos activos vigentes.
   * - El usuario actual es el PRIMERO elegible en cola según created_at (ignorando turnos vencidos,
   *   que pasan a 'vencido' por UPDATE condicional).
   * - Realiza UPDATE condicional estado 'esperando' -> 'notificado', verifica 1 fila afectada
   *   e inserta su propia notificación 'turno_lista_espera' con datos.funcion_id.
   */
  async reclamarTurno(funcionIdEspecifica?: string): Promise<void> {
    const userId = this.auth.perfil()?.id;
    if (!userId || this.reclamando) return;

    this.reclamando = true;
    try {
      await this.vencerTurnosExpirados(funcionIdEspecifica);

      let queryMisEsperas = this.supabase.client
        .from('lista_espera')
        .select(
          `
          id,
          funcion_id,
          user_id,
          estado,
          created_at,
          funciones (
            id,
            inicio,
            estado,
            peliculas ( titulo )
          )
        `
        )
        .eq('user_id', userId)
        .eq('estado', ESTADOS_LISTA_ESPERA.ESPERANDO)
        .order('created_at', { ascending: true })
        .order('id', { ascending: true });

      if (funcionIdEspecifica) {
        queryMisEsperas = queryMisEsperas.eq('funcion_id', funcionIdEspecifica);
      }

      const { data: misFilas, error: errMis } = await queryMisEsperas;
      if (errMis || !misFilas || misFilas.length === 0) return;

      const minutosEspera = await this.obtenerMinutosEspera();
      const ahora = new Date();
      const ahoraIso = ahora.toISOString();

      for (const fila of misFilas as any[]) {
        const fn = fila.funciones;
        if (!fn || fn.estado !== ESTADOS_FUNCION.PROGRAMADA) continue;
        if (new Date(fn.inicio).getTime() <= ahora.getTime()) continue;

        const funcionId = String(fila.funcion_id);

        // 1. Vencer cualquier turno expirado de esta función
        await this.vencerTurnosExpirados(funcionId);

        // 2. Verificar butacas libres
        const resLibres = await this.contarButacasLibres(funcionId);
        if (!resLibres.ok || resLibres.data <= 0) continue;

        // 3. Contar turnos activos vigentes en esta función
        const { count: turnosActivosCount } = await this.supabase.client
          .from('lista_espera')
          .select('id', { count: 'exact', head: true })
          .eq('funcion_id', funcionId)
          .eq('estado', ESTADOS_LISTA_ESPERA.NOTIFICADO)
          .gt('expira_at', ahoraIso);

        const turnosActivos = turnosActivosCount ?? 0;
        if (resLibres.data <= turnosActivos) continue;

        // 4. Verificar que este usuario sea el PRIMERO elegible por created_at (RN-X3)
        const { data: primeroCola } = await this.supabase.client
          .from('lista_espera')
          .select('id, user_id, created_at')
          .eq('funcion_id', funcionId)
          .eq('estado', ESTADOS_LISTA_ESPERA.ESPERANDO)
          .order('created_at', { ascending: true })
          .order('id', { ascending: true })
          .limit(1)
          .maybeSingle();

        if (!primeroCola || String(primeroCola.id) !== String(fila.id)) {
          continue;
        }

        // 5. UPDATE condicional 'esperando' -> 'notificado' verificando exactamente 1 fila afectada
        const expiraIso = new Date(ahora.getTime() + minutosEspera * 60_000).toISOString();

        const { data: reclamada, error: errClaim } = await this.supabase.client
          .from('lista_espera')
          .update({
            estado: ESTADOS_LISTA_ESPERA.NOTIFICADO,
            notificado_at: ahoraIso,
            expira_at: expiraIso,
          })
          .eq('id', fila.id)
          .eq('user_id', userId)
          .eq('estado', ESTADOS_LISTA_ESPERA.ESPERANDO)
          .select('id');

        if (errClaim || !reclamada || reclamada.length !== 1) {
          continue;
        }

        // 6. Insertar su PROPIA notificación 'turno_lista_espera' con datos.funcion_id
        const tituloPeli = String(fn.peliculas?.titulo ?? 'la película');
        await this.supabase.client.from('notificaciones').insert({
          user_id: userId,
          tipo: TIPOS_NOTIFICACION.TURNO_LISTA_ESPERA,
          mensaje: `¡Se liberó una butaca para "${tituloPeli}"! Tenés ${minutosEspera} minutos para completar tu compra antes de que pase al siguiente.`,
          datos: {
            funcion_id: funcionId,
            lista_espera_id: String(fila.id),
            expira_at: expiraIso,
          },
        });
      }
    } finally {
      this.reclamando = false;
    }
  }

  /**
   * Inicia la escucha Realtime en la sesión del usuario autenticado sobre:
   * - entradas (UPDATE a 'cancelada')
   * - reservas_butaca (DELETE)
   * - lista_espera (UPDATE a 'vencido' / 'cancelado')
   * para reclamar el turno de 15 minutos en vivo cuando otro usuario libera una butaca.
   */
  iniciarEscuchaTurnos(userId: string): void {
    if (this.usuarioEscuchandoId === userId && this.canalLiberaciones) {
      return;
    }

    this.detenerEscuchaTurnos();
    this.usuarioEscuchandoId = userId;

    // Chequeo inmediato al iniciar sesión o abrir la app
    void this.reclamarTurno();

    this.canalLiberaciones = this.supabase.client
      .channel(`waitlist-liberaciones-${userId}`)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'entradas' },
        (payload) => {
          const nuevoEstado = (payload.new as { estado?: string } | null)?.estado;
          const funcionId = (payload.new as { funcion_id?: string } | null)?.funcion_id;
          if (nuevoEstado === ESTADOS_ENTRADA.CANCELADA) {
            void this.reclamarTurno(funcionId);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'reservas_butaca' },
        () => {
          void this.reclamarTurno();
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'lista_espera' },
        (payload) => {
          const nuevo = payload.new as { estado?: string; funcion_id?: string } | null;
          if (
            nuevo?.estado === ESTADOS_LISTA_ESPERA.VENCIDO ||
            nuevo?.estado === ESTADOS_LISTA_ESPERA.CANCELADO
          ) {
            void this.reclamarTurno(nuevo.funcion_id);
          }
        }
      )
      .subscribe();
  }

  detenerEscuchaTurnos(): void {
    this.usuarioEscuchandoId = null;
    if (this.canalLiberaciones) {
      void this.supabase.client.removeChannel(this.canalLiberaciones);
      this.canalLiberaciones = null;
    }
  }

  /**
   * Marca como 'comprado' el registro activo ('esperando' o 'notificado') del usuario
   * al finalizar la compra de entradas de esa función (update condicional, sin romper el flujo si falla).
   */
  async marcarCompradoSiCorresponde(funcionId: string, userId: string): Promise<void> {
    try {
      await this.supabase.client
        .from('lista_espera')
        .update({
          estado: ESTADOS_LISTA_ESPERA.COMPRADO,
          expira_at: null,
        })
        .eq('funcion_id', funcionId)
        .eq('user_id', userId)
        .in('estado', [ESTADOS_LISTA_ESPERA.ESPERANDO, ESTADOS_LISTA_ESPERA.NOTIFICADO]);
    } catch {
      // No interrumpir una compra ya pagada si falla la actualización auxiliar
    }
  }

  /**
   * Consulta el registro actual del usuario en una función (venciendo turnos expirados al consultar).
   */
  async obtenerMiRegistroEnFuncion(funcionId: string): Promise<Result<ListaEsperaItem | null>> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      return ok(null);
    }

    await this.vencerTurnosExpirados(funcionId);
    await this.reclamarTurno(funcionId);

    const { data, error } = await this.supabase.client
      .from('lista_espera')
      .select('id, funcion_id, user_id, estado, notificado_at, expira_at, created_at')
      .eq('funcion_id', funcionId)
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      return fail(traducirError(error));
    }

    return ok((data as ListaEsperaItem | null) ?? null);
  }

  /**
   * RF-ESP-01 / RF-ESP-02: Anota al usuario registrado en la lista de espera de una función agotada.
   */
  async anotarse(funcionId: string): Promise<Result<ListaEsperaItem>> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      return fail('Iniciá sesión para anotarte en la lista de espera.');
    }

    const resAgotada = await this.verificarFuncionAgotada(funcionId);
    if (!resAgotada.ok) {
      return fail(resAgotada.error);
    }
    if (!resAgotada.data) {
      return fail('Todavía hay butacas disponibles en esta función. Podés elegirlas directamente en el mapa.');
    }

    const resExistente = await this.obtenerMiRegistroEnFuncion(funcionId);
    if (resExistente.ok && resExistente.data) {
      const reg = resExistente.data;
      if (
        reg.estado === ESTADOS_LISTA_ESPERA.ESPERANDO ||
        reg.estado === ESTADOS_LISTA_ESPERA.NOTIFICADO
      ) {
        return fail('Ya estás anotado en la lista de espera de esta función.');
      }

      const { data: reactivado, error: errUpd } = await this.supabase.client
        .from('lista_espera')
        .update({
          estado: ESTADOS_LISTA_ESPERA.ESPERANDO,
          notificado_at: null,
          expira_at: null,
          created_at: new Date().toISOString(),
        })
        .eq('id', reg.id)
        .eq('user_id', userId)
        .select('id, funcion_id, user_id, estado, notificado_at, expira_at, created_at')
        .single();

      if (errUpd) {
        return fail(traducirError(errUpd));
      }
      return ok(reactivado as ListaEsperaItem);
    }

    const { data, error } = await this.supabase.client
      .from('lista_espera')
      .insert({
        funcion_id: funcionId,
        user_id: userId,
        estado: ESTADOS_LISTA_ESPERA.ESPERANDO,
      })
      .select('id, funcion_id, user_id, estado, notificado_at, expira_at, created_at')
      .single();

    if (error) {
      if (error.code === '23505') {
        return fail('Ya estás anotado en la lista de espera de esta función.');
      }
      return fail(traducirError(error));
    }

    return ok(data as ListaEsperaItem);
  }

  /**
   * Baja voluntaria de la lista de espera (marca 'cancelado' y dispara reclamo del siguiente).
   */
  async darseDeBaja(listaEsperaId: string): Promise<Result<void>> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      return fail('Tenés que iniciar sesión para modificar tu lista de espera.');
    }

    const { error } = await this.supabase.client
      .from('lista_espera')
      .update({
        estado: ESTADOS_LISTA_ESPERA.CANCELADO,
        expira_at: null,
      })
      .eq('id', listaEsperaId)
      .eq('user_id', userId);

    if (error) {
      return fail(traducirError(error));
    }

    return ok(undefined);
  }

  /**
   * RF-ESP-05 / RN-X3 / RN-X4: Lista las inscripciones del usuario en su perfil,
   * evaluando primero vencimientos y reclamo de turno al consultar.
   */
  async listarMisListasEspera(): Promise<Result<MiListaEsperaDetalle[]>> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      return fail('Tenés que iniciar sesión para ver tus listas de espera.');
    }

    await this.vencerTurnosExpirados();
    await this.reclamarTurno();

    const { data, error } = await this.supabase.client
      .from('lista_espera')
      .select(`
        id,
        funcion_id,
        user_id,
        estado,
        notificado_at,
        expira_at,
        created_at,
        funciones (
          id,
          inicio,
          formato,
          idioma,
          estado,
          salas ( nombre ),
          peliculas ( id, titulo, poster_url )
        )
      `)
      .eq('user_id', userId)
      .in('estado', [ESTADOS_LISTA_ESPERA.ESPERANDO, ESTADOS_LISTA_ESPERA.NOTIFICADO])
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      return fail(traducirError(error));
    }

    const filas = (data ?? []) as any[];
    const resultados: MiListaEsperaDetalle[] = [];

    const ahoraMs = Date.now();
    for (const row of filas) {
      const fn = row.funciones;
      if (!fn || fn.estado !== ESTADOS_FUNCION.PROGRAMADA) continue;
      if (!this.esFuncionVigente(fn.inicio, ahoraMs)) continue;

      const { count } = await this.supabase.client
        .from('lista_espera')
        .select('id', { count: 'exact', head: true })
        .eq('funcion_id', row.funcion_id)
        .in('estado', [ESTADOS_LISTA_ESPERA.ESPERANDO, ESTADOS_LISTA_ESPERA.NOTIFICADO])
        .lt('created_at', row.created_at);

      const posicion = (count ?? 0) + 1;

      resultados.push({
        id: String(row.id),
        funcion_id: String(row.funcion_id),
        pelicula_id: String(fn.peliculas?.id ?? ''),
        pelicula_titulo: String(fn.peliculas?.titulo ?? 'Película'),
        pelicula_poster_url: fn.peliculas?.poster_url ?? null,
        sala_nombre: String(fn.salas?.nombre ?? 'Sala'),
        funcion_inicio: String(fn.inicio),
        funcion_formato: String(fn.formato ?? ''),
        funcion_idioma: String(fn.idioma ?? ''),
        estado: row.estado as EstadoListaEspera,
        notificado_at: row.notificado_at ?? null,
        expira_at: row.expira_at ?? null,
        created_at: String(row.created_at),
        posicion,
      });
    }

    return ok(resultados);
  }

  suscribirCambiosPerfil(onCambio: () => void): void {
    this.desuscribirPerfil();

    this.canalPerfil = this.supabase.client
      .channel(`lista-espera-perfil-${crypto.randomUUID()}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'lista_espera' },
        () => onCambio()
      )
      .subscribe();
  }

  desuscribirPerfil(): void {
    if (this.canalPerfil) {
      void this.supabase.client.removeChannel(this.canalPerfil);
      this.canalPerfil = null;
    }
  }

  /**
   * Resumen administrativo de personas en espera por función (venciendo turnos expirados al consultar).
   */
  async listarResumenAdmin(): Promise<Result<ResumenEsperaAdminItem[]>> {
    await this.vencerTurnosExpirados();

    const { data, error } = await this.supabase.client
      .from('lista_espera')
      .select(`
        id,
        funcion_id,
        estado,
        funciones (
          id,
          inicio,
          formato,
          estado,
          salas ( nombre ),
          peliculas ( titulo )
        )
      `)
      .in('estado', [ESTADOS_LISTA_ESPERA.ESPERANDO, ESTADOS_LISTA_ESPERA.NOTIFICADO]);

    if (error) {
      return fail(traducirError(error));
    }

    const agrupado = new Map<string, ResumenEsperaAdminItem>();
    const ahoraMs = Date.now();
    for (const row of (data ?? []) as any[]) {
      const fn = row.funciones;
      if (!fn || fn.estado !== ESTADOS_FUNCION.PROGRAMADA) continue;
      if (!this.esFuncionVigente(fn.inicio, ahoraMs)) continue;

      const fId = String(row.funcion_id);
      let item = agrupado.get(fId);
      if (!item) {
        item = {
          funcion_id: fId,
          pelicula_titulo: String(fn.peliculas?.titulo ?? 'Película'),
          sala_nombre: String(fn.salas?.nombre ?? 'Sala'),
          funcion_inicio: String(fn.inicio),
          funcion_formato: String(fn.formato ?? ''),
          cantidad_esperando: 0,
          cantidad_notificados: 0,
          total_activos: 0,
        };
        agrupado.set(fId, item);
      }

      if (row.estado === ESTADOS_LISTA_ESPERA.ESPERANDO) {
        item.cantidad_esperando += 1;
      } else if (row.estado === ESTADOS_LISTA_ESPERA.NOTIFICADO) {
        item.cantidad_notificados += 1;
      }
      item.total_activos += 1;
    }

    const lista = Array.from(agrupado.values()).sort(
      (a, b) =>
        a.funcion_inicio.localeCompare(b.funcion_inicio) ||
        a.funcion_id.localeCompare(b.funcion_id)
    );

    return ok(lista);
  }

  ngOnDestroy(): void {
    this.desuscribirPerfil();
    this.detenerEscuchaTurnos();
  }
}