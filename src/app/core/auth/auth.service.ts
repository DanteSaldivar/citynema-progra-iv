import { Injectable, signal, computed, inject, Injector } from '@angular/core';
import { SupabaseService } from '../supabase.service';
import { Perfil, RolUsuario, TipoSangre } from '../models/database.types';
import { ROLES_USUARIO } from '../models/constantes';
import { CLAVES_PERMISO_ADMIN, ClavePermisoAdmin, ItemMenuAdmin, PERMISOS_ADMIN, } from './permisos';
import { Result, fail, ok } from '../utils/result';
import { traducirError } from '../utils/errores';
import { ReservasService } from '../../features/compra/reserva.service';
import { CarritoService } from '../../features/compra/carrito.service';

export interface RegistroDTO {
  email: string;
  password: string;
  nombre: string;
  apellido: string;
  fecha_nacimiento: string; // YYYY-MM-DD
  tipo_sangre: TipoSangre;
  color_ojos: string;
  dias_vacaciones: number;
}

@Injectable({
  providedIn: 'root',
})
export class AuthService {
  private readonly supabaseService = inject(SupabaseService);
  private readonly injector = inject(Injector);

  private perfilSignal = signal<Perfil | null>(null);
  private permisosRolSignal = signal<ClavePermisoAdmin[]>([]);
  private cargandoSignal = signal<boolean>(true);

  readonly perfil = computed(() => this.perfilSignal());
  readonly estaAutenticado = computed(() => !!this.perfilSignal());
  readonly rol = computed<RolUsuario | null>(() => this.perfilSignal()?.rol ?? null);
  readonly esAdmin = computed(() => this.perfilSignal()?.rol === ROLES_USUARIO.ADMIN);
  readonly esEmpleado = computed(() => this.perfilSignal()?.rol === ROLES_USUARIO.EMPLEADO);
  readonly esCliente = computed(() => this.perfilSignal()?.rol === ROLES_USUARIO.CLIENTE);
  readonly cargando = computed(() => this.cargandoSignal());

  // RN-X2: rol base 'admin' tiene todos los permisos; el resto usa los de su rol_id
  readonly permisosEfectivos = computed<ClavePermisoAdmin[]>(() => {
    const p = this.perfilSignal();
    if (!p) return [];
    if (p.rol === ROLES_USUARIO.ADMIN) {
      return [...CLAVES_PERMISO_ADMIN];
    }
    return this.permisosRolSignal();
  });

  readonly puedeAccederPanelAdmin = computed(() => {
    if (!this.estaAutenticado()) return false;
    return this.esAdmin() || this.permisosEfectivos().length > 0;
  });

  private inicializacion: Promise<void>;

  constructor() {
    this.inicializacion = this.inicializarSesion();
  }

  async esperarInicializacion(): Promise<void> {
    return this.inicializacion;
  }

  private async inicializarSesion(): Promise<void> {
    try {
      const {
        data: { session },
      } = await this.supabaseService.client.auth.getSession();

      if (session?.user) {
        await this.cargarPerfil(session.user.id);
      } else {
        this.permisosRolSignal.set([]);
      }
    } finally {
      this.cargandoSignal.set(false);
    }

    // Escucha cambios en el estado de autenticación (login, logout, refresh)
    this.supabaseService.client.auth.onAuthStateChange(async (_event, session) => {
      if (session?.user) {
        await this.cargarPerfil(session.user.id);
      } else {
        this.perfilSignal.set(null);
        this.permisosRolSignal.set([]);
      }
    });
  }

  async cargarPerfil(userId: string): Promise<Perfil | null> {
    const { data, error } = await this.supabaseService.client
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .single();

    if (error || !data) {
      console.error('Error cargando perfil:', error);
      this.perfilSignal.set(null);
      this.permisosRolSignal.set([]);
      return null;
    }

    const perfil = data as Perfil;
    await this.cargarPermisosDePerfil(perfil);
    this.perfilSignal.set(perfil);
    return perfil;
  }

  private async cargarPermisosDePerfil(perfil: Perfil): Promise<void> {
    if (perfil.rol === ROLES_USUARIO.ADMIN) {
      this.permisosRolSignal.set([...CLAVES_PERMISO_ADMIN]);
      return;
    }

    const rolId = (perfil as Perfil & { rol_id?: string | null }).rol_id ?? null;
    if (!rolId) {
      this.permisosRolSignal.set([]);
      return;
    }

    const { data, error } = await this.supabaseService.client
      .from('rol_permisos')
      .select('permiso')
      .eq('rol_id', rolId);

    if (error || !data) {
      console.error('Error cargando permisos de rol:', error);
      this.permisosRolSignal.set([]);
      return;
    }

    const validos = new Set<string>(CLAVES_PERMISO_ADMIN);
    const lista = data
      .map((row) => String(row.permiso))
      .filter((perm): perm is ClavePermisoAdmin => validos.has(perm));

    this.permisosRolSignal.set(Array.from(new Set(lista)));
  }

  async refrescarPermisos(): Promise<void> {
    const p = this.perfilSignal();
    if (!p) return;
    await this.cargarPerfil(p.id);
  }

  /**
   * RN-X2: rol base 'admin' -> true siempre; de lo contrario, verifica permisosEfectivos().
   */
  tienePermiso(permiso: ClavePermisoAdmin): boolean {
    if (!this.estaAutenticado()) return false;
    if (this.esAdmin()) return true;
    return this.permisosEfectivos().includes(permiso);
  }

  obtenerMenuAdmin(): ItemMenuAdmin[] {
    return CLAVES_PERMISO_ADMIN
      .filter((clave) => clave !== 'roles' && this.tienePermiso(clave))
      .map((clave) => ({
        clave,
        etiqueta: PERMISOS_ADMIN[clave].etiqueta,
        ruta: PERMISOS_ADMIN[clave].ruta,
      }));
  }

  /**
   * RF-AUT-01: Registro con los 7 campos requeridos por el cliente.
   * Crea la cuenta en Supabase Auth e inserta en public.profiles en secuencia.
   */
  async registrar(dto: RegistroDTO): Promise<Result<Perfil>> {
    // 1. Crear usuario en Auth
    const { data: authData, error: authError } = await this.supabaseService.client.auth.signUp({
      email: dto.email.trim(),
      password: dto.password,
    });

    if (authError || !authData.user) {
      return fail(traducirError(authError ?? 'Error al crear credenciales de acceso.'));
    }

    // Si Supabase tiene activada la confirmación por correo, signUp devuelve user sin session
    if (!authData.session) {
      return fail(
        'La cuenta se creó pero requiere confirmación de email en Supabase. Revisá tu casilla o desactivá "Confirm email" en Auth -> Providers -> Email.'
      );
    }

    // 2. Insertar perfil en public.profiles (rol por defecto: 'cliente')
    const { error: profileError } = await this.supabaseService.client.from('profiles').insert({
      id: authData.user.id,
      email: dto.email.trim(),
      nombre: dto.nombre.trim(),
      apellido: dto.apellido.trim(),
      fecha_nacimiento: dto.fecha_nacimiento,
      tipo_sangre: dto.tipo_sangre,
      color_ojos: dto.color_ojos.trim(),
      dias_vacaciones: Number(dto.dias_vacaciones),
      rol: ROLES_USUARIO.CLIENTE,
    });

    if (profileError) {
      return fail(traducirError(profileError));
    }

    const perfil = await this.cargarPerfil(authData.user.id);
    if (!perfil) {
      return fail('La cuenta se creó, pero no se pudo cargar el perfil del usuario.');
    }

    return ok(perfil);
  }

  /**
   * RF-AUT-02: Inicio de sesión con email y contraseña.
   */
  async iniciarSesion(email: string, pass: string): Promise<Perfil> {
    const { data, error } = await this.supabaseService.client.auth.signInWithPassword({
      email,
      password: pass,
    });

    if (error || !data.user) {
      throw new Error(traducirError(error ?? 'Credenciales inválidas.'));
    }

    const perfil = await this.cargarPerfil(data.user.id);
    if (!perfil) throw new Error('No se encontró el perfil del usuario.');
    return perfil;
  }

  async cerrarSesion(): Promise<void> {
    const userIdActual = this.perfil()?.id ?? null;
    const reservasService = this.injector.get(ReservasService);
    const carritoService = this.injector.get(CarritoService);
    await reservasService.liberarReservasDeSesionActual(userIdActual);
    carritoService.limpiarTodo();
    await this.supabaseService.client.auth.signOut();
    this.perfilSignal.set(null);
    this.permisosRolSignal.set([]);
  }
}