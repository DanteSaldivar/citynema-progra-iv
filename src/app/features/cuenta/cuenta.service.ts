import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { AuthService } from '../../core/auth/auth.service';

export interface SaldosUsuario {
  saldoPuntos: number;
  saldoCredito: number;
}

@Injectable({
  providedIn: 'root',
})
export class CuentaService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);

  private readonly saldosSignal = signal<SaldosUsuario>({
    saldoPuntos: 0,
    saldoCredito: 0,
  });

  readonly saldos = computed(() => this.saldosSignal());

  constructor() {
    effect(() => {
      if (this.auth.estaAutenticado() && this.auth.perfil()?.id) {
        void this.refrescarSaldos();
      } else {
        this.saldosSignal.set({ saldoPuntos: 0, saldoCredito: 0 });
      }
    });
  }

  async getDatosPerfil(): Promise<SaldosUsuario> {
    const userId = this.auth.perfil()?.id;
    if (!userId) {
      throw new Error('Usuario no autenticado');
    }

    const [{ data: puntos, error: errPuntos }, { data: creditos, error: errCreditos }] =
      await Promise.all([
        this.supabase.client.from('puntos_movimientos').select('puntos').eq('user_id', userId),
        this.supabase.client.from('creditos_movimientos').select('monto').eq('user_id', userId),
      ]);

    if (errPuntos) throw errPuntos;
    if (errCreditos) throw errCreditos;

    const datos: SaldosUsuario = {
      saldoPuntos: (puntos ?? []).reduce((acc, m) => acc + Number(m.puntos || 0), 0),
      saldoCredito: (creditos ?? []).reduce((acc, m) => acc + Number(m.monto || 0), 0),
    };

    this.saldosSignal.set(datos);
    return datos;
  }

  async refrescarSaldos(): Promise<SaldosUsuario | null> {
    if (!this.auth.estaAutenticado() || !this.auth.perfil()?.id) {
      this.saldosSignal.set({ saldoPuntos: 0, saldoCredito: 0 });
      return null;
    }

    try {
      return await this.getDatosPerfil();
    } catch (error) {
      console.error('Error al refrescar saldos de cuenta', error);
      return null;
    }
  }

  async getHistorialCompras() {
    const userId = this.auth.perfil()?.id;
    const { data, error } = await this.supabase.client
      .from('ordenes')
      .select(`
        id, total, estado, created_at,
        entradas ( id, estado, funciones ( inicio, peliculas(titulo, poster_url) ) )
      `)
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) throw error;
    return data;
  }

  /**
   * Obtiene las recompensas configuradas por el admin
   */
  async getRecompensas() {
    const { data, error } = await this.supabase.client
      .from('recompensas')
      .select('*')
      .eq('activa', true);

    if (error) throw error;
    return data;
  }

  /**
   * Obtiene las películas que el usuario ya vio (entradas en estado 'usada' o de funciones pasadas)
   * y adjunta la reseña si el usuario ya la calificó.
   */
  async getMisPeliculasVistas(): Promise<
    Array<{
      id: string;
      titulo: string;
      poster_url: string | null;
      ultima_fecha: string;
      calificacion: number;
      comentario: string;
      tieneResena: boolean;
    }>
  > {
    const userId = this.auth.perfil()?.id;
    if (!userId) return [];

    const { data: entradas, error: errEntradas } = await this.supabase.client
      .from('entradas')
      .select(
        `
        id,
        estado,
        ordenes!inner (
          user_id,
          estado
        ),
        funciones!inner (
          inicio,
          peliculas!inner (
            id,
            titulo,
            poster_url,
            activa
          )
        )
      `
      )
      .eq('ordenes.user_id', userId)
      .neq('ordenes.estado', 'cancelada')
      .eq('estado', 'usada')
      .eq('funciones.peliculas.activa', true);

    if (errEntradas) {
      throw new Error(errEntradas.message);
    }

    const { data: resenas, error: errResenas } = await this.supabase.client
      .from('resenias')
      .select('pelicula_id, puntaje, comentario')
      .eq('user_id', userId);

    if (errResenas) throw new Error('Error al cargar reseñas.');

    const resenasPorPeli = new Map<string, { puntaje: number; comentario: string }>();
    for (const r of resenas ?? []) {
      resenasPorPeli.set(String(r.pelicula_id), {
        puntaje: Number(r.puntaje),
        comentario: r.comentario ?? '',
      });
    }

    const peliculasMap = new Map<
      string,
      {
        id: string;
        titulo: string;
        poster_url: string | null;
        ultima_fecha: string;
        calificacion: number;
        comentario: string;
        tieneResena: boolean;
      }
    >();

    for (const entrada of (entradas ?? []) as Array<Record<string, unknown>>) {
      const fn = entrada['funciones'] as {
        inicio: string;
        peliculas: { id: string; titulo: string; poster_url: string | null };
      };
      const peli = fn.peliculas;
      const fecha = fn.inicio;

      const existente = peliculasMap.get(peli.id);
      if (!existente) {
        const miResena = resenasPorPeli.get(peli.id);
        peliculasMap.set(peli.id, {
          id: peli.id,
          titulo: peli.titulo,
          poster_url: peli.poster_url,
          ultima_fecha: fecha,
          calificacion: miResena?.puntaje ?? 0,
          comentario: miResena?.comentario ?? '',
          tieneResena: Boolean(miResena),
        });
      } else if (new Date(fecha) > new Date(existente.ultima_fecha)) {
        existente.ultima_fecha = fecha;
      }
    }

    return Array.from(peliculasMap.values()).sort(
      (a, b) => new Date(b.ultima_fecha).getTime() - new Date(a.ultima_fecha).getTime() || a.id.localeCompare(b.id)
    );
  }

  /**
   * Inserta o actualiza la reseña de una película (Upsert).
   */
  async guardarResena(peliculaId: string, puntaje: number, comentario: string) {
    const userId = this.auth.perfil()?.id;
    if (!userId) throw new Error('Debe iniciar sesión para calificar.');

    const { error } = await this.supabase.client
      .from('resenias')
      .upsert({
        user_id: userId,
        pelicula_id: peliculaId,
        puntaje: puntaje,
        comentario: comentario,
        updated_at: new Date().toISOString()
      }, { onConflict: 'user_id, pelicula_id' }); // Requiere restricción UNIQUE en BD

    if (error) throw new Error(`Error al guardar calificación: ${error.message}`);

    // Auditoría
    await this.supabase.client.from('audit_log').insert({
      actor_id: userId,
      accion: 'dejar_resena',
      entidad: 'resenias',
      entidad_id: peliculaId
    });
  }
}