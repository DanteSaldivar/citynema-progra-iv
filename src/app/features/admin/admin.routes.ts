import { Routes } from '@angular/router';
import { permisoGuard, roleGuard } from '../../core/auth/auth.guard';
import { PERMISOS_ADMIN } from '../../core/models/constantes';

export const ADMIN_ROUTES: Routes = [
  {
    path: '',
    canActivate: [permisoGuard('reportes')],
    data: { permiso: 'reportes' },
    loadComponent: () =>
      import('./admin-dashboard/admin-dashboard.component').then(
        (m) => m.AdminDashboardComponent
      ),
  },
  {
    path: 'peliculas',
    canActivate: [permisoGuard('peliculas')],
    data: { permiso: 'peliculas' },
    loadComponent: () =>
      import('./peliculas/admin-peliculas/admin-peliculas.component').then(
        (m) => m.AdminPeliculasComponent
      ),
  },
  {
    path: 'salas',
    canActivate: [permisoGuard('salas')],
    data: { permiso: 'salas' },
    loadComponent: () =>
      import('./salas/admin-salas/admin-salas.component').then(
        (m) => m.AdminSalasComponent
      ),
  },
  {
    path: 'productos',
    canActivate: [permisoGuard('productos')],
    data: { permiso: 'productos' },
    loadComponent: () =>
      import('./admin-candy/admin-candy.component').then(
        (m) => m.AdminCandyComponent
      ),
  },
  {
    path: 'configuracion',
    canActivate: [permisoGuard('config')],
    data: { permiso: 'config' },
    loadComponent: () =>
      import('./admin-config/admin-config.component').then(
        (m) => m.AdminConfigComponent
      ),
  },
  {
    path: 'funciones',
    canActivate: [permisoGuard('funciones')],
    data: { permiso: 'funciones' },
    loadComponent: () =>
      import('./admin-funciones/admin-funciones.component').then(
        (m) => m.AdminFuncionesComponent
      ),
  },
  {
    path: 'cupones',
    canActivate: [permisoGuard('cupones')],
    data: { permiso: 'cupones' },
    loadComponent: () =>
      import('./admin-cupones/admin-cupones.component').then(
        (m) => m.AdminCuponesComponent
      ),
  },
  {
    path: 'recompensas',
    canActivate: [permisoGuard(PERMISOS_ADMIN.RECOMPENSAS)],
    data: { permiso: PERMISOS_ADMIN.RECOMPENSAS },
    loadComponent: () =>
      import('./recompensas-admin/recompensas-admin.component').then(
        (m) => m.RecompensasAdminComponent
      ),
  },
  {
    path: 'auditoria',
    canActivate: [permisoGuard(PERMISOS_ADMIN.AUDITORIA)],
    data: { permiso: PERMISOS_ADMIN.AUDITORIA },
    loadComponent: () =>
      import('./admin-auditoria/admin-auditoria.component').then(
        (m) => m.AdminAuditoriaComponent
      ),
  },
  {
    path: 'propuestas',
    canActivate: [permisoGuard(PERMISOS_ADMIN.PROPUESTAS)],
    data: { permiso: PERMISOS_ADMIN.PROPUESTAS },
    loadComponent: () =>
      import('./admin-propuestas/admin-propuestas.component').then(
        (m) => m.AdminPropuestasComponent
      ),
  },
  {
    path: 'espera',
    canActivate: [permisoGuard(PERMISOS_ADMIN.ESPERA)],
    data: { permiso: PERMISOS_ADMIN.ESPERA },
    loadComponent: () =>
      import('./admin-espera/admin-espera.component').then(
        (m) => m.AdminEsperaComponent
      ),
  },
  {
    path: 'roles',
    canActivate: [roleGuard(['admin'])],
    loadComponent: () =>
      import('./admin-roles/admin-roles.component').then(
        (m) => m.AdminRolesComponent
      ),
  },
];