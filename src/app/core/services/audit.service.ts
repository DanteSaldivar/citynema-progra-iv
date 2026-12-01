import { Injectable, inject } from '@angular/core';
import { SupabaseService } from '../supabase.service';
import { AuthService } from '../auth/auth.service';
import { ACCION_AUDITORIA_ETIQUETAS, ENTIDAD_AUDITORIA_ETIQUETAS, } from '../models/constantes';
import { Json } from '../models/database.types';
import { fail, ok, Result } from '../utils/result';
import { traducirError } from '../utils/errores';
import { finDelDiaAR, formatearFechaHora, inicioDelDiaAR } from '../utils/fechas';

export interface RegistroAuditoriaInput {
  accion: string;
  entidad: string;
  entidad_id?: string | null;
  datos_antes?: Json | null;
  datos_despues?: Json | null;
}

export type FiltroRolAuditoria = 'todos' | 'admin' | 'empleado' | 'cliente';

export interface FiltroAuditoriaAdmin {
  rolActor?: FiltroRolAuditoria;
  actorTexto?: string;
  desdeYMD?: string;
  hastaYMD?: string;
  pagina: number;
  tamanioPagina: number;
}

export interface ItemAuditoriaAdmin {
  id: number;
  actorId: string | null;
  actorNombre: string;
  actorRol: string;
  actorRolEtiqueta: string;
  accion: string;
  accionEtiqueta: string;
  entidad: string;
  entidadEtiqueta: string;
  resumenDetalle: string;
  fechaHoraAR: string;
}

export interface PaginaAuditoriaAdmin {
  items: ItemAuditoriaAdmin[];
  total: number;
}

interface AuditLogRow {
  id: number;
  actor_id: string | null;
  actor_rol: string | null;
  accion: string;
  entidad: string;
  entidad_id: string | null;
  datos_antes: Json | null;
  datos_despues: Json | null;
  created_at: string;
}

interface ProfileResumenRow {
  id: string;
  nombre: string | null;
  apellido: string | null;
  email: string | null;
}

const ETIQUETAS_ROL_AUDITORIA: Record<string, string> = {
  admin: 'Administrador',
  empleado: 'Empleado',
  cliente: 'Cliente',
};

@Injectable({
  providedIn: 'root',
})
export class AuditService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);

  async registrar(entrada: RegistroAuditoriaInput): Promise<Result<void>> {
    try {
      const perfil = this.auth.perfil();

      const { error } = await this.supabase.client.from('audit_log').insert({
        actor_id: perfil?.id ?? null,
        actor_rol: perfil?.rol ?? null,
        accion: entrada.accion,
        entidad: entrada.entidad,
        entidad_id: entrada.entidad_id ?? null,
        datos_antes: entrada.datos_antes ?? null,
        datos_despues: entrada.datos_despues ?? null,
      });

      if (error) {
        console.error('[AuditService] Error al registrar auditoría:', error);
        return fail(traducirError(error));
      }

      return ok(undefined);
    } catch (err) {
      console.error('[AuditService] Excepción inesperada al registrar auditoría:', err);
      return fail(traducirError(err));
    }
  }

  /**
   * RF-ADM-10 / RN-19: Lista registros de audit_log paginados con range(), orden estable
   * (created_at DESC, id DESC), filtro por rol (admin/empleado/cliente) y fechas AR.
   *
   * NOTA RLS (Punto 11): Actualmente la política SELECT de `audit_log` en Postgres habilita
   * lectura únicamente al rol `admin`. Si en el Anexo de roles personalizados se otorga el
   * permiso `auditoria` a un rol distinto de `admin`, se deberá actualizar la política RLS
   * de `audit_log` para incluir usuarios con ese permiso.
   */
  async listarAuditoria(filtro: FiltroAuditoriaAdmin): Promise<Result<PaginaAuditoriaAdmin>> {
    if (filtro.desdeYMD && filtro.hastaYMD && filtro.desdeYMD > filtro.hastaYMD) {
      return fail('La fecha "Desde" no puede ser posterior a la fecha "Hasta".');
    }

    let actorIdsFiltrados: string[] | null = null;
    const textoActor = filtro.actorTexto?.trim() ?? '';

    if (textoActor) {
      const esUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        textoActor
      );

      if (esUuid) {
        actorIdsFiltrados = [textoActor];
      } else {
        const { data: perfilesMatch, error: errPerf } = await this.supabase.client
          .from('profiles')
          .select('id')
          .or(
            `nombre.ilike.%${textoActor}%,apellido.ilike.%${textoActor}%,email.ilike.%${textoActor}%`
          )
          .limit(200);

        if (errPerf) {
          return fail(traducirError(errPerf));
        }

        actorIdsFiltrados = (perfilesMatch ?? []).map((p) => String(p.id));
        if (actorIdsFiltrados.length === 0) {
          return ok({ items: [], total: 0 });
        }
      }
    }

    const desde = (filtro.pagina - 1) * filtro.tamanioPagina;
    const hasta = desde + filtro.tamanioPagina - 1;

    let query = this.supabase.client
      .from('audit_log')
      .select(
        'id, actor_id, actor_rol, accion, entidad, entidad_id, datos_antes, datos_despues, created_at',
        { count: 'exact' }
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(desde, hasta);

    if (filtro.rolActor === 'cliente') {
      query = query.is('actor_rol', null);
    } else if (filtro.rolActor && filtro.rolActor !== 'todos') {
      query = query.eq('actor_rol', filtro.rolActor);
    }
    if (actorIdsFiltrados) {
      query = query.in('actor_id', actorIdsFiltrados);
    }
    if (filtro.desdeYMD) {
      query = query.gte('created_at', inicioDelDiaAR(filtro.desdeYMD));
    }
    if (filtro.hastaYMD) {
      query = query.lte('created_at', finDelDiaAR(filtro.hastaYMD));
    }

    const { data, error, count } = await query;
    if (error) {
      return fail(traducirError(error));
    }

    const filas = (data ?? []) as AuditLogRow[];
    const actorIdsUnicos = Array.from(
      new Set(filas.map((f) => f.actor_id).filter((id): id is string => Boolean(id)))
    );

    const mapaPerfiles = new Map<string, string>();
    if (actorIdsUnicos.length > 0) {
      const { data: perfiles } = await this.supabase.client
        .from('profiles')
        .select('id, nombre, apellido, email')
        .in('id', actorIdsUnicos);

      for (const p of (perfiles ?? []) as ProfileResumenRow[]) {
        const nombreCompleto = `${p.nombre ?? ''} ${p.apellido ?? ''}`.trim();
        mapaPerfiles.set(p.id, nombreCompleto || p.email || p.id);
      }
    }

    const items: ItemAuditoriaAdmin[] = filas.map((row) => {
      const actorNombre = !row.actor_id
        ? 'Sistema'
        : mapaPerfiles.get(row.actor_id) ?? row.actor_id;

      const rolNormalizado = row.actor_rol ?? (row.actor_id ? 'cliente' : '');

      return {
        id: row.id,
        actorId: row.actor_id,
        actorNombre,
        actorRol: rolNormalizado || '—',
        actorRolEtiqueta:
          ETIQUETAS_ROL_AUDITORIA[rolNormalizado] ?? (rolNormalizado || 'Sistema'),
        accion: row.accion,
        accionEtiqueta: this.formatearAccion(row.accion),
        entidad: row.entidad,
        entidadEtiqueta: ENTIDAD_AUDITORIA_ETIQUETAS[row.entidad] ?? row.entidad,
        resumenDetalle: this.construirResumenDetalle(row),
        fechaHoraAR: formatearFechaHora(row.created_at),
      };
    });

    return ok({
      items,
      total: count ?? 0,
    });
  }

  private formatearAccion(accion: string): string {
    if (ACCION_AUDITORIA_ETIQUETAS[accion]) {
      return ACCION_AUDITORIA_ETIQUETAS[accion];
    }
    const limpia = accion.replace(/_/g, ' ').trim();
    return limpia ? limpia.charAt(0).toUpperCase() + limpia.slice(1) : 'Acción registrada';
  }

  private construirResumenDetalle(row: AuditLogRow): string {
    const antes =
      row.datos_antes && typeof row.datos_antes === 'object' && !Array.isArray(row.datos_antes)
        ? (row.datos_antes as Record<string, unknown>)
        : null;
    const despues =
      row.datos_despues &&
        typeof row.datos_despues === 'object' &&
        !Array.isArray(row.datos_despues)
        ? (row.datos_despues as Record<string, unknown>)
        : null;

    if (antes && despues && 'precio_base' in antes && 'precio_base' in despues) {
      return `Precio base: $${antes['precio_base']} → $${despues['precio_base']}`;
    }

    if (despues) {
      if (despues['pelicula_titulo']) {
        const sala = despues['sala_nombre'] ? ` · ${despues['sala_nombre']}` : '';
        return `${despues['pelicula_titulo']}${sala}`;
      }
      if (despues['codigo_qr']) {
        return `Ticket QR: ${String(despues['codigo_qr']).slice(0, 8)}…`;
      }
      if (despues['codigo_escaneado']) {
        return `Retiro Candy · Código: ${String(despues['codigo_escaneado']).slice(0, 8)}…`;
      }
      if (despues['titulo']) {
        return String(despues['titulo']);
      }
      if (despues['nombre']) {
        return String(despues['nombre']);
      }
      if (despues['codigo']) {
        return `Código: ${String(despues['codigo'])}`;
      }
      if (despues['estado']) {
        return `Nuevo estado: ${String(despues['estado'])}`;
      }
    }

    return row.entidad_id ? `ID: ${row.entidad_id.slice(0, 8)}…` : '—';
  }
}