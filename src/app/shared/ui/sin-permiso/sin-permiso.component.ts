import { Component, inject } from '@angular/core';
import { Router, RouterLink } from '@angular/router';

@Component({
  imports: [RouterLink],
  selector: 'app-sin-permiso',
  styleUrl: './sin-permiso.component.css',
  templateUrl: './sin-permiso.component.html',
})
export class SinPermisoComponent {
  private readonly router = inject(Router);

  irACartelera(): void {
    void this.router.navigateByUrl('/home');
  }
}