import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { PwaService } from '../services/pwa.service';
import { ToastService } from '../services/toast.service';

/** Bloquea las rutas de compra cuando no hay conexión a internet. */
export const onlineGuard: CanActivateFn = () => {
  const pwa = inject(PwaService);
  const toast = inject(ToastService);
  const router = inject(Router);

  if (pwa.online()) return true;

  toast.error('Necesitás conexión a internet para reservar butacas o completar una compra.');
  return router.createUrlTree(['/sin-conexion']);
};