import { inject, Injectable } from '@angular/core';
import { TipoCupon } from '../../../core/models/constantes';
import { Cupon } from '../../../core/models/database.types';
import { AuditService } from '../../../core/services/audit.service';
import { SupabaseService } from '../../../core/supabase.service';
import { fail, ok, Result } from '../../../core/utils/result';
import { traducirError } from '../../../core/utils/errores';


export interface CuponConUsos extends Cupon {
  usos_totales: number;
}

export interface PayloadCupon {
  codigo: string;
  descripcion: string | null;
  tipo: TipoCupon;
  porcentaje: number;
  edad_minima: number | null;
  vigencia_desde: string;
  vigencia_hasta: string | null;
  usos_maximos: number | null;
  usos_por_usuario: number;
  activo: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class AdminCuponesService {
  private readonly supabase = inject(SupabaseService);
  private readonly audit = inject(AuditService);

  /** Lista todos los cupones con su cantidad de usos registrados, ordenados de forma estable. */
  async listarTodos(): Promise<Result<CuponConUsos[]>> {
    const { data, error } = await this.supabase.client
      .from('cupones')
      .select('*, cupon_usos(count)')
      .order('created_at', { ascending: false })
      .order('id', { ascending: true });

    if (error) {
      return fail(traducirError(error));
    }

    const lista: CuponConUsos[] = (data ?? []).map((row: Record<string, unknown>) => {
      const usosArr = row['cupon_usos'] as Array<{ count: number }> | undefined;
      const { cupon_usos: _ignorar, ...resto } = row;
      return {
        ...(resto as unknown as Cupon),
        usos_totales: usosArr?.[0]?.count ?? 0,
      };
    });

    return ok(lista);
  }

  /** Crea un cupón nuevo y deja registro en el log de auditoría. */
  async crear(payload: PayloadCupon): Promise<Result<Cupon>> {
    const datosLimpios: PayloadCupon = {
      ...payload,
      codigo: payload.codigo.trim().toUpperCase(),
      edad_minima: payload.tipo === 'edad_minima' ? payload.edad_minima : null,
    };

    const { data, error } = await this.supabase.client
      .from('cupones')
      .insert(datosLimpios)
      .select('*')
      .single();

    if (error) {
      return fail(traducirError(error));
    }

    const creado = data as Cupon;
    await this.audit.registrar({
      accion: 'crear_cupon',
      entidad: 'cupones',
      entidad_id: creado.id,
      datos_despues: {
        codigo: creado.codigo,
        tipo: creado.tipo,
        porcentaje: creado.porcentaje,
        edad_minima: creado.edad_minima,
        activo: creado.activo,
      },
    });

    return ok(creado);
  }

  /** Actualiza un cupón existente registrando valores anteriores y nuevos (incluyendo porcentaje). */
  async actualizar(anterior: Cupon, payload: PayloadCupon): Promise<Result<Cupon>> {
    const datosLimpios: PayloadCupon = {
      ...payload,
      codigo: payload.codigo.trim().toUpperCase(),
      edad_minima: payload.tipo === 'edad_minima' ? payload.edad_minima : null,
    };

    const { data, error } = await this.supabase.client
      .from('cupones')
      .update(datosLimpios)
      .eq('id', anterior.id)
      .select('*')
      .single();

    if (error) {
      return fail(traducirError(error));
    }

    const actualizado = data as Cupon;
    await this.audit.registrar({
      accion: 'editar_cupon',
      entidad: 'cupones',
      entidad_id: actualizado.id,
      datos_antes: {
        codigo: anterior.codigo,
        tipo: anterior.tipo,
        porcentaje: anterior.porcentaje,
        edad_minima: anterior.edad_minima,
        activo: anterior.activo,
      },
      datos_despues: {
        codigo: actualizado.codigo,
        tipo: actualizado.tipo,
        porcentaje: actualizado.porcentaje,
        edad_minima: actualizado.edad_minima,
        activo: actualizado.activo,
      },
    });

    return ok(actualizado);
  }

  /** Activa o desactiva un cupón y registra el cambio en auditoría. */
  async cambiarEstadoActivo(cupon: Cupon, activo: boolean): Promise<Result<Cupon>> {
    const { data, error } = await this.supabase.client
      .from('cupones')
      .update({ activo })
      .eq('id', cupon.id)
      .select('*')
      .single();

    if (error) {
      return fail(traducirError(error));
    }

    const actualizado = data as Cupon;
    await this.audit.registrar({
      accion: activo ? 'activar_cupon' : 'desactivar_cupon',
      entidad: 'cupones',
      entidad_id: cupon.id,
      datos_antes: { activo: cupon.activo },
      datos_despues: { activo: actualizado.activo },
    });

    return ok(actualizado);
  }
}