import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { PERMISO_ADMIN_ETIQUETAS, PERMISOS_ADMIN, PermisoAdmin, } from '../../../core/models/constantes';
import { ModalService } from '../../../core/services/modal.service';
import { ToastService } from '../../../core/services/toast.service';
import { RolConfigurable, RolesService, UsuarioAsignacionItem, } from '../services/roles.service';

@Component({
  imports: [ReactiveFormsModule],
  selector: 'app-admin-roles',
  styleUrl: './admin-roles.component.css',
  templateUrl: './admin-roles.component.html',
})
export class AdminRolesComponent implements OnInit {
  private readonly rolesService = inject(RolesService);
  private readonly fb = inject(FormBuilder);
  private readonly toast = inject(ToastService);
  private readonly modal = inject(ModalService);

  readonly permisosDisponibles: PermisoAdmin[] = Object.values(PERMISOS_ADMIN);
  readonly etiquetasPermisos = PERMISO_ADMIN_ETIQUETAS;

  readonly roles = signal<RolConfigurable[]>([]);
  readonly cargandoRoles = signal<boolean>(true);
  readonly errorRoles = signal<string | null>(null);
  readonly guardandoRol = signal<boolean>(false);
  readonly rolEditandoId = signal<string | null>(null);
  readonly permisosSeleccionados = signal<PermisoAdmin[]>([]);

  // Buscador paginado de usuarios (solo rol base 'cliente')
  readonly busquedaUsuario = signal<string>('');
  readonly paginaUsuario = signal<number>(1);
  readonly tamanoPagina = 6;
  readonly usuariosResultado = signal<UsuarioAsignacionItem[]>([]);
  readonly totalUsuarios = signal<number>(0);
  readonly cargandoUsuarios = signal<boolean>(true);
  readonly errorUsuarios = signal<string | null>(null);
  readonly seleccionRolPorUsuario = signal<Record<string, string>>({});
  readonly procesandoUsuarioId = signal<string | null>(null);

  // Usuarios con rol personalizado
  readonly usuariosConRol = signal<UsuarioAsignacionItem[]>([]);
  readonly cargandoAsignados = signal<boolean>(true);

  readonly totalPaginasUsuarios = computed(() =>
    Math.max(1, Math.ceil(this.totalUsuarios() / this.tamanoPagina))
  );

  readonly formRol = this.fb.nonNullable.group({
    nombre: ['', [Validators.required, Validators.maxLength(60)]],
    descripcion: ['', [Validators.maxLength(200)]],
  });

  ngOnInit(): void {
    void this.cargarTodo();
  }

  async cargarTodo(): Promise<void> {
    await Promise.all([
      this.cargarRoles(),
      this.buscarUsuarios(),
      this.cargarUsuariosConRol(),
    ]);
  }

  async cargarRoles(): Promise<void> {
    this.cargandoRoles.set(true);
    this.errorRoles.set(null);

    const res = await this.rolesService.listarRoles();
    if (res.ok) {
      this.roles.set(res.data);
    } else {
      this.errorRoles.set(res.error);
    }
    this.cargandoRoles.set(false);
  }

  tienePermisoSeleccionado(permiso: PermisoAdmin): boolean {
    return this.permisosSeleccionados().includes(permiso);
  }

  togglePermiso(permiso: PermisoAdmin): void {
    this.permisosSeleccionados.update((actuales) =>
      actuales.includes(permiso)
        ? actuales.filter((p) => p !== permiso)
        : [...actuales, permiso]
    );
  }

  iniciarEdicionRol(rol: RolConfigurable): void {
    this.rolEditandoId.set(rol.id);
    this.formRol.patchValue({
      nombre: rol.nombre,
      descripcion: rol.descripcion ?? '',
    });
    this.permisosSeleccionados.set([...rol.permisos]);
  }

  cancelarEdicionRol(): void {
    this.rolEditandoId.set(null);
    this.formRol.reset({ nombre: '', descripcion: '' });
    this.permisosSeleccionados.set([]);
  }

  async guardarRol(): Promise<void> {
    if (this.guardandoRol()) return;
    if (this.formRol.invalid) {
      this.formRol.markAllAsTouched();
      this.toast.error('Completá el nombre del rol.');
      return;
    }

    this.guardandoRol.set(true);
    const { nombre, descripcion } = this.formRol.getRawValue();
    const permisos = this.permisosSeleccionados();
    const editId = this.rolEditandoId();

    try {
      if (!editId) {
        const res = await this.rolesService.crearRol({
          nombre,
          descripcion: descripcion || null,
          permisos,
        });
        if (!res.ok) {
          this.toast.error(res.error);
          return;
        }
        this.toast.exito(`Rol "${res.data.nombre}" creado.`);
      } else {
        const anterior = this.roles().find((r) => r.id === editId);
        const res = await this.rolesService.editarRol({
          rolId: editId,
          nombre,
          descripcion: descripcion || null,
          permisos,
          datosAntes: {
            nombre: anterior?.nombre ?? nombre,
            descripcion: anterior?.descripcion ?? null,
            permisos: anterior?.permisos ?? [],
          },
        });
        if (!res.ok) {
          this.toast.error(res.error);
          return;
        }
        this.toast.exito('Rol actualizado.');
      }

      this.cancelarEdicionRol();
      await Promise.all([this.cargarRoles(), this.cargarUsuariosConRol()]);
    } finally {
      this.guardandoRol.set(false);
    }
  }

  async eliminarRol(rol: RolConfigurable): Promise<void> {
    const mensaje =
      rol.usuariosAsignados > 0
        ? `El rol "${rol.nombre}" tiene ${rol.usuariosAsignados} usuario(s) asignado(s). Si continuás, se les quitará el rol y se eliminará el rol.`
        : `¿Seguro que querés eliminar el rol "${rol.nombre}"?`;

    const confirmado = await this.modal.confirmar({
      titulo: 'Eliminar rol',
      mensaje,
      textoConfirmar: 'Eliminar rol',
      peligroso: true,
    });

    if (!confirmado) return;

    const res = await this.rolesService.eliminarRol(rol);
    if (!res.ok) {
      this.toast.error(res.error);
      return;
    }

    if (this.rolEditandoId() === rol.id) {
      this.cancelarEdicionRol();
    }
    this.toast.info(`Rol "${rol.nombre}" eliminado.`);
    await Promise.all([
      this.cargarRoles(),
      this.buscarUsuarios(),
      this.cargarUsuariosConRol(),
    ]);
  }

  onCambioBusqueda(valor: string): void {
    this.busquedaUsuario.set(valor);
    this.paginaUsuario.set(1);
    void this.buscarUsuarios();
  }

  cambiarPagina(nuevaPagina: number): void {
    if (nuevaPagina < 1 || nuevaPagina > this.totalPaginasUsuarios()) return;
    this.paginaUsuario.set(nuevaPagina);
    void this.buscarUsuarios();
  }

  async buscarUsuarios(): Promise<void> {
    this.cargandoUsuarios.set(true);
    this.errorUsuarios.set(null);

    const res = await this.rolesService.buscarUsuariosAsignables({
      busqueda: this.busquedaUsuario(),
      pagina: this.paginaUsuario(),
      tamanoPagina: this.tamanoPagina,
    });

    if (res.ok) {
      this.usuariosResultado.set(res.data.items);
      this.totalUsuarios.set(res.data.total);
      const mapaInicial: Record<string, string> = {};
      for (const u of res.data.items) {
        if (u.rol_id) mapaInicial[u.id] = u.rol_id;
      }
      this.seleccionRolPorUsuario.update((prev) => ({ ...mapaInicial, ...prev }));
    } else {
      this.errorUsuarios.set(res.error);
    }

    this.cargandoUsuarios.set(false);
  }

  onSeleccionRolUsuario(usuarioId: string, rolId: string): void {
    this.seleccionRolPorUsuario.update((prev) => ({ ...prev, [usuarioId]: rolId }));
  }

  async asignarRol(usuario: UsuarioAsignacionItem): Promise<void> {
    if (this.procesandoUsuarioId()) return;
    const rolIdElegido = this.seleccionRolPorUsuario()[usuario.id] ?? '';
    if (!rolIdElegido) {
      this.toast.error('Seleccioná un rol de la lista antes de asignar.');
      return;
    }

    const rolObj = this.roles().find((r) => r.id === rolIdElegido) ?? null;
    this.procesandoUsuarioId.set(usuario.id);

    try {
      const res = await this.rolesService.asignarRolUsuario(
        usuario,
        rolIdElegido,
        rolObj?.nombre ?? null
      );
      if (!res.ok) {
        this.toast.error(res.error);
        return;
      }
      this.toast.exito(`Rol asignado a ${usuario.email}.`);
      await Promise.all([
        this.cargarRoles(),
        this.buscarUsuarios(),
        this.cargarUsuariosConRol(),
      ]);
    } finally {
      this.procesandoUsuarioId.set(null);
    }
  }

  async quitarRol(usuario: UsuarioAsignacionItem): Promise<void> {
    if (this.procesandoUsuarioId()) return;
    this.procesandoUsuarioId.set(usuario.id);

    try {
      const res = await this.rolesService.asignarRolUsuario(usuario, null, null);
      if (!res.ok) {
        this.toast.error(res.error);
        return;
      }
      this.seleccionRolPorUsuario.update((prev) => {
        const copia = { ...prev };
        delete copia[usuario.id];
        return copia;
      });
      this.toast.info(`Rol quitado a ${usuario.email}.`);
      await Promise.all([
        this.cargarRoles(),
        this.buscarUsuarios(),
        this.cargarUsuariosConRol(),
      ]);
    } finally {
      this.procesandoUsuarioId.set(null);
    }
  }

  async cargarUsuariosConRol(): Promise<void> {
    this.cargandoAsignados.set(true);
    const res = await this.rolesService.listarUsuariosConRolPersonalizado();
    if (res.ok) {
      this.usuariosConRol.set(res.data);
    }
    this.cargandoAsignados.set(false);
  } 
}