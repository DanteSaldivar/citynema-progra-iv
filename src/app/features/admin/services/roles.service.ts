import { Injectable, inject } from '@angular/core';
import { AuthService } from '../../../core/auth/auth.service';
import { PermisoAdmin } from '../../../core/models/constantes';
import { SupabaseService } from '../../../core/supabase.service';
import { traducirError } from '../../../core/utils/errores';
import { fail, ok, Result } from '../../../core/utils/result';

export interface RolConfigurable {
  id: string;
  nombre: string;
  descripcion: string | null;
  permisos: PermisoAdmin[];
  usuariosAsignados: number;
}

export interface UsuarioAsignacionItem {
  id: string;
  nombre: string;
  apellido: string;
  email: string;
  rol: string;
  rol_id: string | null;
  rolNombre: string | null;
}

@Injectable({
  providedIn: 'root',
})
export class RolesService {
  private readonly supabase = inject(SupabaseService);
  private readonly auth = inject(AuthService);

  private esAdminBase(): boolean {
    return this.auth.perfil()?.rol === 'admin';
  }

  async listarRoles(): Promise<Result<RolConfigurable[]>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede gestionar roles.');
    }

    const [resRoles, resPermisos, resPerfiles] = await Promise.all([
      this.supabase.client
        .from('roles')
        .select('id, nombre, descripcion, created_at')
        .order('nombre', { ascending: true })
        .order('id', { ascending: true }),
      this.supabase.client
        .from('rol_permisos')
        .select('rol_id, permiso'),
      this.supabase.client
        .from('profiles')
        .select('id, rol_id')
        .not('rol_id', 'is', null),
    ]);

    if (resRoles.error) {
      return fail(traducirError(resRoles.error));
    }
    if (resPermisos.error) {
      return fail(traducirError(resPermisos.error));
    }
    if (resPerfiles.error) {
      return fail(traducirError(resPerfiles.error));
    }

    const mapaPermisos = new Map<string, PermisoAdmin[]>();
    for (const row of resPermisos.data ?? []) {
      const rolId = String(row.rol_id);
      const perm = row.permiso as PermisoAdmin;
      const arr = mapaPermisos.get(rolId) ?? [];
      arr.push(perm);
      mapaPermisos.set(rolId, arr);
    }

    const mapaUsuarios = new Map<string, number>();
    for (const p of resPerfiles.data ?? []) {
      if (!p.rol_id) continue;
      const rId = String(p.rol_id);
      mapaUsuarios.set(rId, (mapaUsuarios.get(rId) ?? 0) + 1);
    }

    const roles: RolConfigurable[] = (resRoles.data ?? []).map((r) => {
      const id = String(r.id);
      return {
        id,
        nombre: String(r.nombre),
        descripcion: r.descripcion ? String(r.descripcion) : null,
        permisos: mapaPermisos.get(id) ?? [],
        usuariosAsignados: mapaUsuarios.get(id) ?? 0,
      };
    });

    return ok(roles);
  }

  async crearRol(params: {
    nombre: string;
    descripcion: string | null;
    permisos: PermisoAdmin[];
  }): Promise<Result<RolConfigurable>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede crear roles.');
    }

    const nombreLimpio = params.nombre.trim();
    if (!nombreLimpio) {
      return fail('Ingresá un nombre para el rol.');
    }

    const { data: creado, error: errRol } = await this.supabase.client
      .from('roles')
      .insert({
        nombre: nombreLimpio,
        descripcion: params.descripcion?.trim() ? params.descripcion.trim() : null,
      })
      .select('id, nombre, descripcion')
      .single();

    if (errRol || !creado) {
      if (errRol?.code === '23505') {
        return fail('Ya existe un rol con ese nombre.');
      }
      return fail(traducirError(errRol));
    }

    const rolId = String(creado.id);
    const permisosUnicos = Array.from(new Set(params.permisos));

    if (permisosUnicos.length > 0) {
      const filasPermisos = permisosUnicos.map((permiso) => ({
        rol_id: rolId,
        permiso,
      }));
      const { error: errPerm } = await this.supabase.client
        .from('rol_permisos')
        .insert(filasPermisos);

      if (errPerm) {
        return fail(traducirError(errPerm));
      }
    }

    await this.registrarAuditoria('crear_rol', rolId, null, {
      nombre: nombreLimpio,
      descripcion: creado.descripcion ?? null,
      permisos: permisosUnicos,
    });

    return ok({
      id: rolId,
      nombre: String(creado.nombre),
      descripcion: creado.descripcion ? String(creado.descripcion) : null,
      permisos: permisosUnicos,
      usuariosAsignados: 0,
    });
  }

  async editarRol(params: {
    rolId: string;
    nombre: string;
    descripcion: string | null;
    permisos: PermisoAdmin[];
    datosAntes: { nombre: string; descripcion: string | null; permisos: PermisoAdmin[] };
  }): Promise<Result<void>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede editar roles.');
    }

    const nombreLimpio = params.nombre.trim();
    if (!nombreLimpio) {
      return fail('El nombre del rol no puede estar vacío.');
    }

    const { error: errUpd } = await this.supabase.client
      .from('roles')
      .update({
        nombre: nombreLimpio,
        descripcion: params.descripcion?.trim() ? params.descripcion.trim() : null,
      })
      .eq('id', params.rolId);

    if (errUpd) {
      if (errUpd.code === '23505') {
        return fail('Ya existe otro rol con ese nombre.');
      }
      return fail(traducirError(errUpd));
    }

    const { error: errDelPerm } = await this.supabase.client
      .from('rol_permisos')
      .delete()
      .eq('rol_id', params.rolId);

    if (errDelPerm) {
      return fail(traducirError(errDelPerm));
    }

    const permisosUnicos = Array.from(new Set(params.permisos));
    if (permisosUnicos.length > 0) {
      const { error: errInsPerm } = await this.supabase.client
        .from('rol_permisos')
        .insert(permisosUnicos.map((permiso) => ({ rol_id: params.rolId, permiso })));

      if (errInsPerm) {
        return fail(traducirError(errInsPerm));
      }
    }

    await this.registrarAuditoria('editar_rol', params.rolId, params.datosAntes, {
      nombre: nombreLimpio,
      descripcion: params.descripcion?.trim() ? params.descripcion.trim() : null,
      permisos: permisosUnicos,
    });

    return ok(undefined);
  }

  /**
   * DECISIÓN PROPIA: si el rol tiene usuarios asignados, desasigna rol_id en profiles
   * antes de eliminar el rol y registra en audit_log.
   */
  async eliminarRol(rol: RolConfigurable): Promise<Result<void>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede eliminar roles.');
    }

    if (rol.usuariosAsignados > 0) {
      const { error: errClear } = await this.supabase.client
        .from('profiles')
        .update({ rol_id: null })
        .eq('rol_id', rol.id);

      if (errClear) {
        return fail(traducirError(errClear));
      }
    }

    const { error: errDelPerm } = await this.supabase.client
      .from('rol_permisos')
      .delete()
      .eq('rol_id', rol.id);

    if (errDelPerm) {
      return fail(traducirError(errClearOrErr(errDelPerm)));
    }

    const { error: errDelRol } = await this.supabase.client
      .from('roles')
      .delete()
      .eq('id', rol.id);

    if (errDelRol) {
      return fail(traducirError(errDelRol));
    }

    await this.registrarAuditoria(
      'eliminar_rol',
      rol.id,
      {
        nombre: rol.nombre,
        permisos: rol.permisos,
        usuarios_desasignados: rol.usuariosAsignados,
      },
      null
    );

    return ok(undefined);
  }

  async buscarUsuariosAsignables(params: {
    busqueda: string;
    pagina: number;
    tamanoPagina: number;
  }): Promise<Result<{ items: UsuarioAsignacionItem[]; total: number }>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede asignar roles.');
    }

    const desde = Math.max(0, (params.pagina - 1) * params.tamanoPagina);
    const hasta = desde + params.tamanoPagina - 1;
    const termino = params.busqueda.trim();

    let query = this.supabase.client
      .from('profiles')
      .select('id, nombre, apellido, email, rol, rol_id, roles ( nombre )', {
        count: 'exact',
      })
      .in('rol', ['cliente', 'empleado'])
      .order('nombre', { ascending: true })
      .order('apellido', { ascending: true })
      .order('id', { ascending: true })
      .range(desde, hasta);

    if (termino) {
      const escapado = termino.replace(/[%_,]/g, '');
      query = query.or(
        `nombre.ilike.%${escapado}%,apellido.ilike.%${escapado}%,email.ilike.%${escapado}%`
      );
    }

    const { data, error, count } = await query;
    if (error) {
      return fail(traducirError(error));
    }

    const items: UsuarioAsignacionItem[] = ((data ?? []) as any[]).map((row) => ({
      id: String(row.id),
      nombre: String(row.nombre ?? ''),
      apellido: String(row.apellido ?? ''),
      email: String(row.email ?? ''),
      rol: String(row.rol ?? 'cliente'),
      rol_id: row.rol_id ? String(row.rol_id) : null,
      rolNombre: row.roles?.nombre ? String(row.roles.nombre) : null,
    }));

    return ok({ items, total: count ?? 0 });
  }

  async listarUsuariosConRolPersonalizado(): Promise<Result<UsuarioAsignacionItem[]>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede ver los usuarios con rol personalizado.');
    }

    const { data, error } = await this.supabase.client
      .from('profiles')
      .select('id, nombre, apellido, email, rol, rol_id, roles ( nombre )')
      .not('rol_id', 'is', null)
      .order('nombre', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      return fail(traducirError(error));
    }

    const items: UsuarioAsignacionItem[] = ((data ?? []) as any[]).map((row) => ({
      id: String(row.id),
      nombre: String(row.nombre ?? ''),
      apellido: String(row.apellido ?? ''),
      email: String(row.email ?? ''),
      rol: String(row.rol ?? 'cliente'),
      rol_id: row.rol_id ? String(row.rol_id) : null,
      rolNombre: row.roles?.nombre ? String(row.roles.nombre) : null,
    }));

    return ok(items);
  }

  async asignarRolUsuario(
    usuario: UsuarioAsignacionItem,
    nuevoRolId: string | null,
    nuevoRolNombre: string | null
  ): Promise<Result<void>> {
    if (!this.esAdminBase()) {
      return fail('Solo el rol base administrador puede asignar o quitar roles.');
    }

    if (usuario.rol === 'admin') {
      return fail('No se asigna un rol personalizado al administrador base.');
    }

    const { error } = await this.supabase.client
      .from('profiles')
      .update({ rol_id: nuevoRolId })
      .eq('id', usuario.id)
      .neq('rol', 'admin');

    if (error) {
      return fail(traducirError(error));
    }

    const accion = nuevoRolId ? 'asignar_rol' : 'quitar_rol';
    await this.registrarAuditoria(
      accion,
      usuario.id,
      {
        usuario_id: usuario.id,
        usuario_email: usuario.email,
        rol_base: usuario.rol,
        rol_id: usuario.rol_id,
        rol_nombre: usuario.rolNombre,
      },
      {
        usuario_id: usuario.id,
        usuario_email: usuario.email,
        rol_base: usuario.rol,
        rol_id: nuevoRolId,
        rol_nombre: nuevoRolNombre,
      }
    );

    return ok(undefined);
  }

  private async registrarAuditoria(
    accion: string,
    entidadId: string,
    datosAntes: unknown,
    datosDespues: unknown
  ): Promise<void> {
    const actor = this.auth.perfil();
    await this.supabase.client.from('audit_log').insert({
      actor_id: actor?.id ?? null,
      actor_rol: actor?.rol ?? 'admin',
      accion,
      entidad: 'roles',
      entidad_id: entidadId,
      datos_antes: (datosAntes as any) ?? null,
      datos_despues: (datosDespues as any) ?? null,
    });
  }
}

function errClearOrErr(err: unknown) {
  return err;
}