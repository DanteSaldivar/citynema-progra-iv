import { inject, Injectable } from '@angular/core';
import { TIPOS_CUPON } from '../models/constantes';
import { Cupon } from '../models/database.types';
import { ContextoCuponCalculo, ContextoUsuarioCalculo } from '../models/precios.models';
import { SupabaseService } from '../supabase.service';
import { fail, ok, Result } from '../utils/result';
import { traducirError } from '../utils/errores';
import { edadEn, fechaYMDAR } from '../utils/fechas';

@Injectable({
  providedIn: 'root',
})
export class CuponesService {
  private readonly supabase = inject(SupabaseService);

  /**
   * Valida reglas de negocio de un cupón sin acceder a la base de datos.
   */
  validarCuponPuro(
    contexto: ContextoCuponCalculo,
    usuario: ContextoUsuarioCalculo | null | undefined,
    ahora: Date = new Date()
  ): { valido: true } | { valido: false; motivo: string } {
    const { cupon, usosTotalesActuales, usosUsuarioActuales } = contexto;

    if (!cupon.activo) {
      return { valido: false, motivo: 'El cupón ingresado no se encuentra activo.' };
    }

    const hoyAR = fechaYMDAR(ahora);
    const desdeAR = fechaYMDAR(new Date(cupon.vigencia_desde));
    if (hoyAR < desdeAR) {
      return { valido: false, motivo: 'El cupón todavía no entró en vigencia.' };
    }

    if (cupon.vigencia_hasta) {
      const hastaAR = fechaYMDAR(new Date(cupon.vigencia_hasta));
      if (hoyAR > hastaAR) {
        return { valido: false, motivo: 'El cupón se encuentra vencido.' };
      }
    }

    if (cupon.usos_maximos !== null && usosTotalesActuales >= cupon.usos_maximos) {
      return { valido: false, motivo: 'El cupón alcanzó su límite máximo de usos.' };
    }

    if (cupon.tipo === TIPOS_CUPON.PRIMERA_COMPRA) {
      if (!usuario) {
        return {
          valido: false,
          motivo: 'El cupón de bienvenida solo aplica a clientes registrados.',
        };
      }
      if (usuario.tieneOrdenesPagadasPrevias || usosUsuarioActuales > 0) {
        return {
          valido: false,
          motivo: 'El cupón de primera compra ya fue utilizado o tenés compras previas.',
        };
      }
      return { valido: true };
    }

    if (cupon.tipo === TIPOS_CUPON.EDAD_MINIMA) {
      if (!usuario) {
        return {
          valido: false,
          motivo: 'Iniciá sesión para validar un cupón por rango de edad.',
        };
      }
      if (usosUsuarioActuales >= cupon.usos_por_usuario) {
        return { valido: false, motivo: 'Ya alcanzaste el límite de uso para este cupón.' };
      }
      const edadMinima = Number(cupon.edad_minima) || 0;
      const edadUsuario = edadEn(usuario.fechaNacimiento, ahora);
      if (edadUsuario < edadMinima) {
        return {
          valido: false,
          motivo: `Este cupón requiere tener al menos ${edadMinima} años.`,
        };
      }
      return { valido: true };
    }

    // Cupón general: disponible para anónimos (sin conteo por usuario) y registrados
    if (usuario && usosUsuarioActuales >= cupon.usos_por_usuario) {
      return { valido: false, motivo: 'Ya alcanzaste el límite de uso para este cupón.' };
    }

    return { valido: true };
  }

  /**
   * Busca un cupón por código en Supabase junto con sus contadores de usos actuales.
   */
  async buscarContextoPorCodigo(
    codigo: string,
    userId?: string | null
  ): Promise<Result<ContextoCuponCalculo>> {
    const codigoLimpio = codigo.trim().toUpperCase();
    if (!codigoLimpio) {
      return fail('Ingresá un código de cupón.');
    }

    const { data: cupon, error } = await this.supabase.client
      .from('cupones')
      .select('*')
      .eq('codigo', codigoLimpio)
      .maybeSingle();

    if (error) {
      return fail(traducirError(error));
    }

    if (!cupon) {
      return fail('El código de cupón no existe.');
    }

    return this.construirContexto(cupon as Cupon, userId);
  }

  /**
   * Busca el cupón activo de primera compra para aplicarlo automáticamente a usuarios elegibles.
   */
  async obtenerCuponPrimeraCompraAutomatico(
    usuario: ContextoUsuarioCalculo
  ): Promise<Result<ContextoCuponCalculo | null>> {
    if (usuario.tieneOrdenesPagadasPrevias) {
      return ok(null);
    }

    const { data: cupon, error } = await this.supabase.client
      .from('cupones')
      .select('*')
      .eq('tipo', TIPOS_CUPON.PRIMERA_COMPRA)
      .eq('activo', true)
      .order('created_at', { ascending: false })
      .order('id', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      return fail(traducirError(error));
    }

    if (!cupon) {
      return ok(null);
    }

    const resCtx = await this.construirContexto(cupon as Cupon, usuario.userId);
    if (!resCtx.ok) {
      return ok(null);
    }

    const validacion = this.validarCuponPuro(resCtx.data, usuario);
    return ok(validacion.valido ? resCtx.data : null);
  }

  /**
   * Cuenta usos totales y usos del usuario para un cupón dado.
   */
  async construirContexto(
    cupon: Cupon,
    userId?: string | null
  ): Promise<Result<ContextoCuponCalculo>> {
    const { count: usosTotales, error: errTotal } = await this.supabase.client
      .from('cupon_usos')
      .select('*', { count: 'exact', head: true })
      .eq('cupon_id', cupon.id);

    if (errTotal) {
      return fail(traducirError(errTotal));
    }

    let usosUsuario = 0;
    if (userId) {
      const { count, error: errUsr } = await this.supabase.client
        .from('cupon_usos')
        .select('*', { count: 'exact', head: true })
        .eq('cupon_id', cupon.id)
        .eq('user_id', userId);

      if (errUsr) {
        return fail(traducirError(errUsr));
      }
      usosUsuario = count ?? 0;
    }

    return ok({
      cupon,
      usosTotalesActuales: usosTotales ?? 0,
      usosUsuarioActuales: usosUsuario,
    });
  }
}