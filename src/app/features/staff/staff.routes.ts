import { Routes } from '@angular/router';
import { authGuard, roleGuard } from '../../core/auth/auth.guard';

export const STAFF_ROUTES: Routes = [
  {
    path: '',
    canActivate: [authGuard, roleGuard(['empleado'])],
    loadComponent: () => import('./staff-validacion/staff-validacion.component').then(m => m.StaffValidacionComponent)
  },
];