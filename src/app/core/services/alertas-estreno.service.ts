import { inject, Injectable } from '@angular/core';
import { SupabaseService } from '../supabase.service';
import { Result, fail, ok } from '../utils/result';
import { traducirError } from '../utils/errores';
import { hoyAR } from '../utils/fechas';

@Injectable({
  providedIn: 'root',
})
export class AlertasEstrenoService {
  private readonly supabase = inject(SupabaseService);

  /** Devuelve los IDs de películas para las cuales el usuario tiene alerta activa. */
  async obtenerIdsAlertasUsuario(userId: string): Promise<Result<string[]>> {
    const { data, error } = await this.supabase.client
      .from('alertas_estreno')
      .select('pelicula_id')
      .eq('user_id', userId);

    if (error) return fail(traducirError(error));
    return ok((data ?? []).map((r) => String(r.pelicula_id)));
  }

  /** Verifica si el usuario ya tiene una alerta configurada para una película. */
  async tieneAlerta(userId: string, peliculaId: string): Promise<Result<boolean>> {
    const { data, error } = await this.supabase.client
      .from('alertas_estreno')
      .select('id')
      .eq('user_id', userId)
      .eq('pelicula_id', peliculaId)
      .maybeSingle();

    if (error) return fail(traducirError(error));
    return ok(Boolean(data?.id));
  }

  /** Activa o quita la alerta de estreno del usuario para una película (idempotente). */
  async alternarAlerta(userId: string, peliculaId: string, activar: boolean): Promise<Result<boolean>> {
    if (!activar) {
      const { error } = await this.supabase.client
        .from('alertas_estreno')
        .delete()
        .eq('user_id', userId)
        .eq('pelicula_id', peliculaId);

      return error ? fail(traducirError(error)) : ok(false);
    }

    const { data: peli, error: errPeli } = await this.supabase.client
      .from('peliculas')
      .select('fecha_estreno, estado, activa')
      .eq('id', peliculaId)
      .single();

    if (errPeli || !peli || !peli.activa || peli.fecha_estreno <= hoyAR()) {
      return fail('Esta película ya se encuentra estrenada; no admite avisos de estreno.');
    }

    const { data: existente, error: errCheck } = await this.supabase.client
      .from('alertas_estreno')
      .select('id')
      .eq('user_id', userId)
      .eq('pelicula_id', peliculaId)
      .maybeSingle();

    if (errCheck) return fail(traducirError(errCheck));
    if (existente?.id) return ok(true);

    const { error } = await this.supabase.client.from('alertas_estreno').insert({
      user_id: userId,
      pelicula_id: peliculaId,
      notificada: false,
    });

    if (error) {
      if ((error as { code?: string }).code === '23505') return ok(true);
      return fail(traducirError(error));
    }

    return ok(true);
  }
}