import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../../core/supabase.service';
import { Result, fail, ok } from '../../core/utils/result';
import { traducirError } from '../../core/utils/errores';

export interface ReseniaItem {
  id: string;
  pelicula_id: string;
  user_id: string;
  puntaje: number;
  comentario: string | null;
  created_at: string;
  updated_at?: string;
  autor_nombre: string;
}

export interface ResumenResenas {
  promedio: number;
  total: number;
}

export interface PaginaResenas {
  items: ReseniaItem[];
  total: number;
}

export interface ElegibilidadResena {
  puedeResenar: boolean;
  motivo: string | null;
  resenaPropia: ReseniaItem | null;
}

@Injectable({
  providedIn: 'root',
})
export class ResenasService {
  private readonly supabase = inject(SupabaseService);

  /** Formatea el nombre del autor como "Nombre A." sin exponer el email. */
  private formatearAutor(perfil: { nombre?: string; apellido?: string } | null): string {
    const nombre = (perfil?.nombre ?? '').trim();
    const apellido = (perfil?.apellido ?? '').trim();
    const inicial = apellido ? `${apellido.charAt(0).toUpperCase()}.` : '';
    return [nombre, inicial].filter(Boolean).join(' ').trim() || 'Espectador verificado';
  }

  /** Calcula promedio y cantidad de reseñas al vuelo (sin guardar denormalizado). */
  async obtenerResumen(peliculaId: string): Promise<Result<ResumenResenas>> {
    const { data, error } = await this.supabase.client.from('resenias').select('puntaje').eq('pelicula_id', peliculaId);
    if (error) return fail(traducirError(error));

    const lista = data ?? [];
    const total = lista.length;
    if (total === 0) return ok({ promedio: 0, total: 0 });

    const suma = lista.reduce((acc, item) => acc + Number(item.puntaje || 0), 0);
    return ok({ promedio: Number((suma / total).toFixed(1)), total });
  }

  /**  Lista reseñas en orden estable con paginación incremental ("Ver más"). */
  async listarPorPelicula(peliculaId: string, offset = 0, limite = 5): Promise<Result<PaginaResenas>> {
    const { data, error, count } = await this.supabase.client
      .from('resenias')
      .select('id, pelicula_id, user_id, puntaje, comentario, created_at, updated_at, profiles(nombre, apellido)', { count: 'exact' })
      .eq('pelicula_id', peliculaId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .range(offset, offset + limite - 1);

    if (error) return fail(traducirError(error));

    const items: ReseniaItem[] = (data ?? []).map((row: Record<string, unknown>) => {
      const perfil = row['profiles'] as { nombre?: string; apellido?: string } | null;
      return {
        id: String(row['id']),
        pelicula_id: String(row['pelicula_id']),
        user_id: String(row['user_id']),
        puntaje: Number(row['puntaje']),
        comentario: (row['comentario'] as string | null) ?? null,
        created_at: String(row['created_at']),
        updated_at: row['updated_at'] ? String(row['updated_at']) : undefined,
        autor_nombre: this.formatearAutor(perfil),
      };
    });

    return ok({ items, total: count ?? items.length });
  }

  /**
   *  Verifica si el usuario asistió a una función de la película
   * (entrada en estado 'usada' vinculada a una orden no cancelada) y recupera su reseña previa si existe.
   */
  async verificarElegibilidad(userId: string, peliculaId: string): Promise<Result<ElegibilidadResena>> {
    const { data: resenaRow, error: errResena } = await this.supabase.client
      .from('resenias')
      .select('id, pelicula_id, user_id, puntaje, comentario, created_at, updated_at, profiles(nombre, apellido)')
      .eq('pelicula_id', peliculaId)
      .eq('user_id', userId)
      .maybeSingle();

    if (errResena) return fail(traducirError(errResena));

    let resenaPropia: ReseniaItem | null = null;
    if (resenaRow) {
      const r = resenaRow as Record<string, unknown>;
      const perfil = r['profiles'] as { nombre?: string; apellido?: string } | null;
      resenaPropia = {
        id: String(r['id']),
        pelicula_id: String(r['pelicula_id']),
        user_id: String(r['user_id']),
        puntaje: Number(r['puntaje']),
        comentario: (r['comentario'] as string | null) ?? null,
        created_at: String(r['created_at']),
        updated_at: r['updated_at'] ? String(r['updated_at']) : undefined,
        autor_nombre: this.formatearAutor(perfil),
      };
    }

    const { data: funciones, error: errFn } = await this.supabase.client
      .from('funciones')
      .select('id')
      .eq('pelicula_id', peliculaId);

    if (errFn) return fail(traducirError(errFn));

    const funcionIds = (funciones ?? []).map((f) => f.id);
    if (funcionIds.length === 0) {
      return ok({
        puedeResenar: Boolean(resenaPropia),
        motivo: resenaPropia ? null : 'Solo podés reseñar después de asistir a una función de esta película.',
        resenaPropia,
      });
    }

    const { data: ordenes, error: errOrd } = await this.supabase.client
      .from('ordenes')
      .select('id')
      .eq('user_id', userId)
      .neq('estado', 'cancelada');

    if (errOrd) return fail(traducirError(errOrd));

    const ordenIds = (ordenes ?? []).map((o) => o.id);
    if (ordenIds.length === 0) {
      return ok({
        puedeResenar: Boolean(resenaPropia),
        motivo: resenaPropia ? null : 'Necesitás una entrada validada en sala para poder dejar tu reseña.',
        resenaPropia,
      });
    }

    const { data: entradasUsadas, error: errEnt } = await this.supabase.client
      .from('entradas')
      .select('id')
      .in('funcion_id', funcionIds)
      .in('orden_id', ordenIds)
      .eq('estado', 'usada')
      .limit(1);

    if (errEnt) return fail(traducirError(errEnt));

    const asistio = (entradasUsadas ?? []).length > 0;
    return ok({
      puedeResenar: asistio || Boolean(resenaPropia),
      motivo: asistio || resenaPropia ? null : 'Solo quienes validaron su entrada en sala pueden reseñar esta película.',
      resenaPropia,
    });
  }

  /** Crea o actualiza la reseña única del usuario para una película. */
  async guardarResena(userId: string, peliculaId: string, puntaje: number, comentario: string): Promise<Result<ReseniaItem>> {
    const puntajeValido = Math.round(Number(puntaje));
    if (puntajeValido < 1 || puntajeValido > 5) return fail('El puntaje debe estar entre 1 y 5 estrellas.');

    const textoLimpio = comentario.trim().slice(0, 300);
    const comentarioFinal = textoLimpio.length > 0 ? textoLimpio : null;

    const { data: existente } = await this.supabase.client
      .from('resenias')
      .select('id')
      .eq('user_id', userId)
      .eq('pelicula_id', peliculaId)
      .maybeSingle();

    const ahoraIso = new Date().toISOString();
    const consulta = existente?.id
      ? this.supabase.client
          .from('resenias')
          .update({ puntaje: puntajeValido, comentario: comentarioFinal, updated_at: ahoraIso })
          .eq('id', existente.id)
          .eq('user_id', userId)
          .select('id, pelicula_id, user_id, puntaje, comentario, created_at, updated_at, profiles(nombre, apellido)')
          .single()
      : this.supabase.client
          .from('resenias')
          .insert({
            user_id: userId,
            pelicula_id: peliculaId,
            puntaje: puntajeValido,
            comentario: comentarioFinal,
            updated_at: ahoraIso,
          })
          .select('id, pelicula_id, user_id, puntaje, comentario, created_at, updated_at, profiles(nombre, apellido)')
          .single();

    const { data, error } = await consulta;
    if (error || !data) {
      if ((error as { code?: string } | null)?.code === '23505') {
        return fail('Ya registraste una reseña para esta película. Podés editarla desde aquí.');
      }
      return fail(traducirError(error));
    }

    const r = data as Record<string, unknown>;
    const perfil = r['profiles'] as { nombre?: string; apellido?: string } | null;
    return ok({
      id: String(r['id']),
      pelicula_id: String(r['pelicula_id']),
      user_id: String(r['user_id']),
      puntaje: Number(r['puntaje']),
      comentario: (r['comentario'] as string | null) ?? null,
      created_at: String(r['created_at']),
      updated_at: r['updated_at'] ? String(r['updated_at']) : undefined,
      autor_nombre: this.formatearAutor(perfil),
    });
  }

  /** Elimina la reseña propia del usuario. */
  async eliminarResena(resenaId: string, userId: string): Promise<Result<void>> {
    const { error } = await this.supabase.client
      .from('resenias')
      .delete()
      .eq('id', resenaId)
      .eq('user_id', userId);

    return error ? fail(traducirError(error)) : ok(undefined);
  }
}