import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { PwaService } from '../../../core/services/pwa.service';

@Component({
  imports: [RouterLink],
  selector: 'app-sin-conexion',
  styleUrl: './sin-conexion.component.css',
  templateUrl: './sin-conexion.component.html',
})
export class SinConexionComponent {

  readonly pwa = inject(PwaService);
  private readonly router = inject(Router);

  reintentar(): void {
    if (navigator.onLine) {
      this.pwa.online.set(true);
      void this.router.navigate(['/catalogo']);
    }
  }
  
}
