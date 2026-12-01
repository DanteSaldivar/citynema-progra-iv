import { Injectable, inject } from '@angular/core';
import { ACCIONES_AUDITORIA, TIPOS_RECOMPENSA } from '../../../core/models/constantes';
import { Recompensa, TipoRecompensa } from '../../../core/models/database.types';
import { AuditService } from '../../../core/services/audit.service';
import { SupabaseService } from '../../../core/supabase.service';
import { traducirError } from '../../../core/utils/errores';
import { Result, fail, ok } from '../../../core/utils/result';

export interface RecompensaAdminItem extends Recompensa {
  productoNombre: string | null;
  productoActivo: boolean | null;
  cantidadCanjes: number;
}

export interface ProductoOptionAdmin {
  id: string;
  nombre: string;
  precio: number;
}

export interface FiltrosRecompensasAdmin {
  tipo: TipoRecompensa | 'todos';
  estado: 'activas' | 'inactivas' | 'todas';
  pagina: number;
  tamanioPagina: number;
}

export interface PayloadRecompensaAdmin {
  tipo: TipoRecompensa;
  producto_id: string | null;
  descripcion: string;
  costo_puntos: number;
  activa: boolean;
}

@Injectable({
  providedIn: 'root',
})
export class RecompensasAdminService {
  private readonly supabase = inject(SupabaseService);
  private readonly audit = inject(AuditService);

  async listarProductosActivos(): Promise<Result<ProductoOptionAdmin[]>> {
    const { data, error } = await this.supabase.client
      .from('productos')
      .select('id, nombre, precio')
      .eq('activo', true)
      .order('nombre', { ascending: true })
      .order('id', { ascending: true });

    if (error) return fail(traducirError(error));

    const items: ProductoOptionAdmin[] = (data ?? []).map((p: any) => ({
      id: String(p.id),
      nombre: String(p.nombre),
      precio: Number(p.precio) || 0,
    }));
    return ok(items);
  }

  async listar(filtros: FiltrosRecompensasAdmin): Promise<Result<{ items: RecompensaAdminItem[]; total: number }>> {
    const desde = Math.max(0, (filtros.pagina - 1) * filtros.tamanioPagina);
    const hasta = desde + filtros.tamanioPagina - 1;

    let query = this.supabase.client
      .from('recompensas')
      .select('*, productos ( nombre, activo ), canjes ( count )', { count: 'exact' });

    if (filtros.tipo !== 'todos') query = query.eq('tipo', filtros.tipo);
    if (filtros.estado === 'activas') query = query.eq('activa', true);
    if (filtros.estado === 'inactivas') query = query.eq('activa', false);

    const { data, error, count } = await query
      .order('costo_puntos', { ascending: true })
      .order('id', { ascending: true })
      .range(desde, hasta);

    if (error) return fail(traducirError(error));

    const items: RecompensaAdminItem[] = (data ?? []).map((row: any) => ({
      id: String(row.id),
      tipo: row.tipo as TipoRecompensa,
      producto_id: row.producto_id ? String(row.producto_id) : null,
      descripcion: String(row.descripcion ?? ''),
      costo_puntos: Number(row.costo_puntos) || 0,
      activa: Boolean(row.activa),
      productoNombre: row.productos?.nombre ?? null,
      productoActivo: typeof row.productos?.activo === 'boolean' ? row.productos.activo : null,
      cantidadCanjes: Number(row.canjes?.[0]?.count ?? 0),
    }));

    return ok({ items, total: count ?? items.length });
  }

  async crear(payload: PayloadRecompensaAdmin): Promise<Result<Recompensa>> {
    const validacion = this.validarPayload(payload);
    if (validacion) return fail(validacion);

    const registro = {
      tipo: payload.tipo,
      producto_id: payload.tipo === TIPOS_RECOMPENSA.PRODUCTO ? payload.producto_id : null,
      descripcion: payload.descripcion.trim(),
      costo_puntos: Math.trunc(payload.costo_puntos),
      activa: payload.activa,
    };

    const { data, error } = await this.supabase.client.from('recompensas').insert(registro).select('*').single();
    if (error || !data) return fail(traducirError(error));

    const creada = data as Recompensa;
    await this.audit.registrar({
      accion: ACCIONES_AUDITORIA.CREAR_RECOMPENSA,
      entidad: 'recompensas',
      entidad_id: creada.id,
      datos_antes: null,
      datos_despues: {
        tipo: creada.tipo,
        producto_id: creada.producto_id,
        descripcion: creada.descripcion,
        costo_puntos: creada.costo_puntos,
        activa: creada.activa,
      },
    });

    return ok(creada);
  }

  async editar(anterior: RecompensaAdminItem, payload: PayloadRecompensaAdmin): Promise<Result<Recompensa>> {
    const validacion = this.validarPayload(payload);
    if (validacion) return fail(validacion);

    const cambios = {
      tipo: payload.tipo,
      producto_id: payload.tipo === TIPOS_RECOMPENSA.PRODUCTO ? payload.producto_id : null,
      descripcion: payload.descripcion.trim(),
      costo_puntos: Math.trunc(payload.costo_puntos),
      activa: payload.activa,
    };

    const { data, error } = await this.supabase.client
      .from('recompensas')
      .update(cambios)
      .eq('id', anterior.id)
      .select('*')
      .single();

    if (error || !data) return fail(traducirError(error));

    const actualizada = data as Recompensa;
    await this.audit.registrar({
      accion: ACCIONES_AUDITORIA.EDITAR_RECOMPENSA,
      entidad: 'recompensas',
      entidad_id: actualizada.id,
      datos_antes: {
        tipo: anterior.tipo,
        producto_id: anterior.producto_id,
        descripcion: anterior.descripcion,
        costo_puntos: anterior.costo_puntos,
        activa: anterior.activa,
      },
      datos_despues: {
        tipo: actualizada.tipo,
        producto_id: actualizada.producto_id,
        descripcion: actualizada.descripcion,
        costo_puntos: actualizada.costo_puntos,
        activa: actualizada.activa,
      },
    });

    return ok(actualizada);
  }

  async toggleActiva(item: RecompensaAdminItem): Promise<Result<Recompensa>> {
    const nuevoEstado = !item.activa;
    const { data, error } = await this.supabase.client
      .from('recompensas')
      .update({ activa: nuevoEstado })
      .eq('id', item.id)
      .select('*')
      .single();

    if (error || !data) return fail(traducirError(error));

    const actualizada = data as Recompensa;
    await this.audit.registrar({
      accion: ACCIONES_AUDITORIA.TOGGLE_RECOMPENSA,
      entidad: 'recompensas',
      entidad_id: actualizada.id,
      datos_antes: { activa: item.activa, costo_puntos: item.costo_puntos },
      datos_despues: { activa: actualizada.activa, costo_puntos: actualizada.costo_puntos },
    });

    return ok(actualizada);
  }

  private validarPayload(payload: PayloadRecompensaAdmin): string | null {
    if (!payload.descripcion.trim()) return 'Ingresá una descripción para la recompensa.';
    const costo = Number(payload.costo_puntos);
    if (!Number.isInteger(costo) || costo <= 0) return 'El costo en puntos debe ser un número entero mayor a 0.';
    if (payload.tipo === TIPOS_RECOMPENSA.PRODUCTO && !payload.producto_id) {
      return 'Seleccioná el producto de Candy Bar asociado a esta recompensa.';
    }
    return null;
  }
}