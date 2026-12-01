import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../../core/auth/auth.service';
import { ACCIONES_AUDITORIA, ESTADOS_PROPUESTA, TIPOS_NOTIFICACION, } from '../../../core/models/constantes';
import { EstadoPropuestaPelicula, PropuestaPelicula } from '../../../core/models/database.types';
import { SupabaseService } from '../../../core/supabase.service';
import { traducirError } from '../../../core/utils/errores';
import { fail, ok, Result } from '../../../core/utils/result';

export interface CrearPropuestaDTO {
    titulo: string;
    descripcion: string;
    motivo: string;
}

export interface PropuestaAdminItem extends PropuestaPelicula {
    proponente_nombre: string;
    proponente_email: string;
}

@Injectable({
    providedIn: 'root',
})
export class PropuestasService {
    private readonly supabase = inject(SupabaseService);
    private readonly auth = inject(AuthService);

    /**
     * RF-PRO-03: Lista todas las propuestas del usuario autenticado en orden estable.
     */
    async listarMisPropuestas(): Promise<Result<PropuestaPelicula[]>> {
        const userId = this.auth.perfil()?.id;
        if (!userId) {
            return fail('Tenés que iniciar sesión para ver tus propuestas.');
        }

        const { data, error } = await this.supabase.client
            .from('propuestas_pelicula')
            .select('id, user_id, titulo, descripcion, motivo, estado, resuelta_por, resuelta_at, created_at')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .order('id', { ascending: true });

        if (error) {
            return fail(traducirError(error));
        }

        return ok((data ?? []) as PropuestaPelicula[]);
    }

    /**
     * RF-PRO-01 / RF-PRO-02 / RN-X1: Crea una propuesta de película.
     * La unicidad de una sola pendiente por usuario la garantiza el índice único parcial
     * uq_propuestas_pelicula_user_pendiente (código 23505).
     */
    async crearPropuesta(dto: CrearPropuestaDTO): Promise<Result<PropuestaPelicula>> {
        const userId = this.auth.perfil()?.id;
        if (!userId) {
            return fail('Tenés que iniciar sesión para enviar una propuesta.');
        }

        const { data, error } = await this.supabase.client
            .from('propuestas_pelicula')
            .insert({
                user_id: userId,
                titulo: dto.titulo.trim(),
                descripcion: dto.descripcion.trim(),
                motivo: dto.motivo.trim(),
                estado: ESTADOS_PROPUESTA.PENDIENTE,
            })
            .select('id, user_id, titulo, descripcion, motivo, estado, resuelta_por, resuelta_at, created_at')
            .single();

        if (error) {
            if (error.code === '23505') {
                return fail(
                    'Ya tenés una propuesta pendiente de revisión. Esperá a que administración la resuelva para enviar otra.'
                );
            }
            return fail(traducirError(error));
        }

        return ok(data as PropuestaPelicula);
    }

    /**
     * RF-PRO-04: Lista todas las propuestas para administración con filtro opcional por estado.
     */
    async listarAdmin(
        estado: EstadoPropuestaPelicula | 'todas' = 'todas'
    ): Promise<Result<PropuestaAdminItem[]>> {
        let query = this.supabase.client
            .from('propuestas_pelicula')
            .select('id, user_id, titulo, descripcion, motivo, estado, resuelta_por, resuelta_at, created_at')
            .order('created_at', { ascending: false })
            .order('id', { ascending: true });

        if (estado !== 'todas') {
            query = query.eq('estado', estado);
        }

        const { data, error } = await query;

        if (error) {
            return fail(traducirError(error));
        }

        const filas = (data ?? []) as PropuestaPelicula[];
        if (filas.length === 0) {
            return ok([]);
        }

        const userIds = Array.from(new Set(filas.map((f) => f.user_id)));
        const { data: perfilesData } = await this.supabase.client
            .from('profiles')
            .select('id, nombre, apellido, email')
            .in('id', userIds);

        const mapaPerfiles = new Map<string, { nombre: string; email: string }>();
        for (const p of perfilesData ?? []) {
            const nombreCompleto = `${p.nombre ?? ''} ${p.apellido ?? ''}`.trim() || p.email;
            mapaPerfiles.set(String(p.id), {
                nombre: nombreCompleto,
                email: String(p.email ?? ''),
            });
        }

        const items: PropuestaAdminItem[] = filas.map((f) => {
            const prof = mapaPerfiles.get(f.user_id);
            return {
                ...f,
                proponente_nombre: prof?.nombre ?? 'Cliente',
                proponente_email: prof?.email ?? '—',
            };
        });

        return ok(items);
    }

    /**
     * RF-PRO-04 / RF-PRO-05: Marca la propuesta como 'aceptada' mediante UPDATE condicional
     * sobre estado = 'pendiente', notifica al proponente y registra en audit_log.
     */
    async aceptarPropuesta(propuesta: PropuestaAdminItem): Promise<Result<PropuestaAdminItem>> {
        const admin = this.auth.perfil();
        if (!admin) {
            return fail('Sesión administrativa inválida.');
        }

        const ahoraIso = new Date().toISOString();

        const { data: actualizada, error } = await this.supabase.client
            .from('propuestas_pelicula')
            .update({
                estado: ESTADOS_PROPUESTA.ACEPTADA,
                resuelta_por: admin.id,
                resuelta_at: ahoraIso,
            })
            .eq('id', propuesta.id)
            .eq('estado', ESTADOS_PROPUESTA.PENDIENTE)
            .select('id, user_id, titulo, descripcion, motivo, estado, resuelta_por, resuelta_at, created_at');

        if (error) {
            return fail(traducirError(error));
        }

        if (!actualizada || actualizada.length === 0) {
            return fail('La propuesta ya fue resuelta anteriormente por otro administrador.');
        }

        await this.supabase.client.from('notificaciones').insert({
            user_id: propuesta.user_id,
            tipo: TIPOS_NOTIFICACION.GENERAL,
            mensaje: `¡Buenas noticias! Tu propuesta de película "${propuesta.titulo}" fue aceptada por administración.`,
            datos: {
                propuesta_id: propuesta.id,
                estado: ESTADOS_PROPUESTA.ACEPTADA,
            },
        });

        await this.supabase.client.from('audit_log').insert({
            actor_id: admin.id,
            actor_rol: admin.rol,
            accion: ACCIONES_AUDITORIA.ACEPTAR_PROPUESTA,
            entidad: 'propuestas_pelicula',
            entidad_id: propuesta.id,
            datos_antes: { estado: ESTADOS_PROPUESTA.PENDIENTE },
            datos_despues: {
                estado: ESTADOS_PROPUESTA.ACEPTADA,
                titulo: propuesta.titulo,
                resuelta_por: admin.id,
                resuelta_at: ahoraIso,
            },
        });

        return ok({
            ...propuesta,
            estado: ESTADOS_PROPUESTA.ACEPTADA,
            resuelta_por: admin.id,
            resuelta_at: ahoraIso,
        });
    }

    /**
     * RF-PRO-04: Marca la propuesta como 'rechazada' mediante UPDATE condicional,
     * envía notificación con el motivo opcional y registra en audit_log.
     */
    async rechazarPropuesta(
        propuesta: PropuestaAdminItem,
        motivoRechazo?: string
    ): Promise<Result<PropuestaAdminItem>> {
        const admin = this.auth.perfil();
        if (!admin) {
            return fail('Sesión administrativa inválida.');
        }

        const ahoraIso = new Date().toISOString();
        const motivoLimpio = motivoRechazo?.trim() ?? '';

        const { data: actualizada, error } = await this.supabase.client
            .from('propuestas_pelicula')
            .update({
                estado: ESTADOS_PROPUESTA.RECHAZADA,
                resuelta_por: admin.id,
                resuelta_at: ahoraIso,
            })
            .eq('id', propuesta.id)
            .eq('estado', ESTADOS_PROPUESTA.PENDIENTE)
            .select('id, user_id, titulo, descripcion, motivo, estado, resuelta_por, resuelta_at, created_at');

        if (error) {
            return fail(traducirError(error));
        }

        if (!actualizada || actualizada.length === 0) {
            return fail('La propuesta ya fue resuelta anteriormente por otro administrador.');
        }

        const mensajeNotif = motivoLimpio
            ? `Tu propuesta de película "${propuesta.titulo}" fue rechazada. Motivo: ${motivoLimpio}`
            : `Tu propuesta de película "${propuesta.titulo}" fue revisada y no fue seleccionada en esta ocasión.`;

        await this.supabase.client.from('notificaciones').insert({
            user_id: propuesta.user_id,
            tipo: TIPOS_NOTIFICACION.GENERAL,
            mensaje: mensajeNotif,
            datos: {
                propuesta_id: propuesta.id,
                estado: ESTADOS_PROPUESTA.RECHAZADA,
                ...(motivoLimpio ? { motivo_rechazo: motivoLimpio } : {}),
            },
        });

        await this.supabase.client.from('audit_log').insert({
            actor_id: admin.id,
            actor_rol: admin.rol,
            accion: ACCIONES_AUDITORIA.RECHAZAR_PROPUESTA,
            entidad: 'propuestas_pelicula',
            entidad_id: propuesta.id,
            datos_antes: { estado: ESTADOS_PROPUESTA.PENDIENTE },
            datos_despues: {
                estado: ESTADOS_PROPUESTA.RECHAZADA,
                titulo: propuesta.titulo,
                resuelta_por: admin.id,
                resuelta_at: ahoraIso,
                ...(motivoLimpio ? { motivo_rechazo: motivoLimpio } : {}),
            },
        });

        return ok({
            ...propuesta,
            estado: ESTADOS_PROPUESTA.RECHAZADA,
            resuelta_por: admin.id,
            resuelta_at: ahoraIso,
        });
    }
}